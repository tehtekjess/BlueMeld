import { describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { failOnce, mockApi, nth, reply } from "../../test/render";
import { typeLabel } from "@shared/observables/labels";
import type { CopSystem } from "@shared/types";
import { copRoutes, fieldControl, renderCop, systems } from "./copTestKit";

const pending = () => new Promise<never>(() => undefined);
const dc = systems.find((s) => s.label === "DC-01")!;
const vm = systems.find((s) => s.kind === "vm")!;
const team = nth(dc.linked, 0);
const red: CopSystem = {
  ...dc,
  id: "csys_red",
  label: "C2-203.0.113.44",
  kind: "unknown",
  band: "red",
  layer: "red_infra",
  source: "ioc",
  role: "",
  criticality: "",
  owner: "",
  zone: "AS64500 hosting",
  identifiers: [],
  linked: [],
};
const withRed = [...systems, red];

/** Open the COP systems tab and wait for the table. */
async function openSystems(routes: Record<string, unknown> = {}) {
  const api = mockApi(copRoutes(routes));
  renderCop("/cop?tab=systems");
  await screen.findByRole("button", { name: "New COP system" });
  return api;
}

const rowOf = async (label: string) => (await screen.findByRole("button", { name: `Edit ${label}` })).closest("tr")!;
const shownLabels = () =>
  screen.queryAllByRole("button", { name: /^Edit / }).map((b) => b.getAttribute("aria-label")!.replace(/^Edit /, ""));
const dialog = () => screen.getByRole("dialog");

describe("COP systems: states", () => {
  it("shows Loading while the systems load", async () => {
    await openSystems({ "GET /cop/systems": pending });

    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("shows a load error, not 'No COP systems match', when the list fails (regression KD-24)", async () => {
    await openSystems({ "GET /cop/systems": reply(500, { detail: "Server error" }) });

    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the COP systems");
    expect(error).toHaveTextContent("Server error");
    expect(screen.queryByText("No COP systems match")).not.toBeInTheDocument();
  });

  it("loads the systems again on Try again (regression KD-24)", async () => {
    const api = await openSystems({ "GET /cop/systems": failOnce(systems) });
    const error = await screen.findByTestId("load-error");

    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("button", { name: `Edit ${dc.label}` })).toBeInTheDocument();
    expect(api.called("GET /cop/systems")).toHaveLength(2);
  });

  it("says no system matches when the COP has none", async () => {
    await openSystems({ "GET /cop/systems": [] });

    expect(await screen.findByText("No COP systems match")).toBeInTheDocument();
  });
});

describe("COP systems: the table", () => {
  it("shows a system's device, role, criticality, layer, source, identifiers and linked team systems", async () => {
    await openSystems();

    const row = await rowOf(dc.label);
    expect(row).toHaveTextContent(dc.role);
    expect(row).toHaveTextContent(dc.criticality);
    expect(row).toHaveTextContent(`${dc.layer}${dc.source}`);
    expect(row).toHaveTextContent(dc.identifiers.map((i) => i.value).join(", "));
    expect(
      within(row)
        .getAllByRole("button", { name: /^Unlink / })
        .map((b) => b.getAttribute("aria-label")),
    ).toEqual(dc.linked.map((l) => `Unlink ${l.label} (${l.workspace_name})`));
  });

  it("shows the kind of a system that is not a host", async () => {
    await openSystems();

    expect(await rowOf(vm.label)).toHaveTextContent(vm.kind);
  });

  it("shows dashes and 'none' for a system with no role, identifiers or links, and its zone", async () => {
    await openSystems({ "GET /cop/systems": withRed });

    const row = await rowOf(red.label);
    expect(row).toHaveTextContent("red infra");
    expect(row).toHaveTextContent(red.zone);
    expect(within(row).getAllByText("—")).toHaveLength(2);
    expect(within(row).getByText("none")).toBeInTheDocument();
  });

  it.each([
    ["Layer", "red_infra", [red.label]],
    ["Band", "red", [red.label]],
    ["Band", "grey", []],
  ])("filters by %s %s", async (filter, value, labels) => {
    await openSystems({ "GET /cop/systems": withRed });
    await rowOf(red.label);

    fireEvent.change(screen.getByRole("combobox", { name: filter }), { target: { value } });

    expect(shownLabels()).toEqual(labels);
  });

  it("says no system matches when the filters leave none", async () => {
    await openSystems();
    await rowOf(dc.label);

    fireEvent.change(screen.getByRole("combobox", { name: "Band" }), { target: { value: "grey" } });

    expect(screen.getByText("No COP systems match")).toBeInTheDocument();
  });

  const owned = systems.filter((s) => s.owner === vm.owner).map((s) => s.label);
  it.each([
    ["label", dc.label.toLowerCase(), [dc.label]],
    ["role", dc.role.toUpperCase(), [dc.label]],
    ["owner", vm.owner, owned],
    ["identifier", nth(dc.identifiers, 1).value, [dc.label]],
    ["zone", red.zone, [red.label]],
  ])("finds systems by %s", async (_field, search, labels) => {
    await openSystems({ "GET /cop/systems": withRed });
    await rowOf(dc.label);

    fireEvent.change(screen.getByRole("textbox", { name: "Label, role, identifier" }), { target: { value: search } });

    expect(shownLabels()).toEqual(labels);
  });

  it("ignores a search of only spaces", async () => {
    await openSystems();
    await rowOf(dc.label);

    fireEvent.change(screen.getByRole("textbox", { name: "Label, role, identifier" }), { target: { value: "   " } });

    expect(shownLabels()).toHaveLength(systems.length);
  });
});

describe("COP systems: adding and editing", () => {
  it("names the device picker by its field's label (regression: the label was not tied to the picker)", async () => {
    await openSystems();

    fireEvent.click(screen.getByRole("button", { name: "New COP system" }));

    expect(within(dialog()).getByLabelText("Device")).toBe(fieldControl(dialog(), "Device"));
  });

  it("names the identifier rows by their field's label (regression: the label was not tied to the rows)", async () => {
    await openSystems();

    fireEvent.click(screen.getByRole("button", { name: "New COP system" }));

    const rows = within(dialog()).getByLabelText("Identifiers");
    expect(within(rows).getByRole("textbox", { name: "Identifier value" })).toBeInTheDocument();
  });

  it("adds a system with its fields and identifiers, trimmed, and closes", async () => {
    const api = await openSystems({ "POST /cop/systems": { id: "csys_new" } });
    fireEvent.click(screen.getByRole("button", { name: "New COP system" }));
    const d = dialog();
    fireEvent.change(fieldControl(d, "Label"), { target: { value: "DC-02" } });
    fireEvent.change(fieldControl(d, "Kind"), { target: { value: "vm" } });
    fireEvent.change(fieldControl(d, "Band"), { target: { value: "grey" } });
    fireEvent.change(fieldControl(d, "Role"), { target: { value: "Backup domain controller" } });
    fireEvent.change(fieldControl(d, "Owner"), { target: { value: "IT" } });
    fireEvent.change(fieldControl(d, "Criticality"), { target: { value: "high" } });
    fireEvent.change(fieldControl(d, "Zone"), { target: { value: "Servers" } });
    fireEvent.change(within(d).getByRole("textbox", { name: "Identifier value" }), { target: { value: " DC-02 " } });
    fireEvent.click(within(d).getByRole("button", { name: "Add identifier" }));
    fireEvent.change(nth(within(d).getAllByRole("textbox", { name: "Identifier value" }), 1), {
      target: { value: "10.4.1.6" },
    });

    fireEvent.click(within(d).getByRole("button", { name: "Add" }));

    expect(await screen.findByText("COP system added")).toBeInTheDocument();
    expect(api.called("POST /cop/systems")[0]?.body).toEqual({
      label: "DC-02",
      kind: "vm",
      device_type: "",
      band: "grey",
      role: "Backup domain controller",
      owner: "IT",
      criticality: "high",
      zone: "Servers",
      layer: "baseline",
      identifiers: [
        { type: "host", value: "DC-02" },
        { type: "ip", value: "10.4.1.6" },
      ],
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() => expect(api.called("GET /cop/systems")).toHaveLength(2));
  });

  it("keeps Add disabled until the system has a label or an identifier", async () => {
    await openSystems();
    fireEvent.click(screen.getByRole("button", { name: "New COP system" }));
    const add = within(dialog()).getByRole("button", { name: "Add" });
    expect(add).toBeDisabled();

    fireEvent.change(fieldControl(dialog(), "Label"), { target: { value: "  " } });
    expect(add).toBeDisabled();

    fireEvent.change(within(dialog()).getByRole("textbox", { name: "Identifier value" }), {
      target: { value: "10.4.1.6" },
    });
    expect(add).toBeEnabled();
  });

  it("sends only the identifiers left with a value, of the type chosen", async () => {
    const api = await openSystems({ "POST /cop/systems": { id: "csys_new" } });
    fireEvent.click(screen.getByRole("button", { name: "New COP system" }));
    const d = dialog();
    fireEvent.change(fieldControl(d, "Label"), { target: { value: "GW-02" } });
    fireEvent.click(within(d).getByRole("button", { name: "Add identifier" }));
    fireEvent.click(within(d).getByRole("button", { name: "Add identifier" }));
    const values = within(d).getAllByRole("textbox", { name: "Identifier value" });
    fireEvent.change(nth(values, 1), { target: { value: "gw-02.corp.example" } });
    fireEvent.change(nth(within(d).getAllByRole("combobox", { name: "Identifier type" }), 1), {
      target: { value: "domain" },
    });
    fireEvent.change(nth(values, 2), { target: { value: "10.4.0.2" } });
    fireEvent.click(nth(within(d).getAllByRole("button", { name: "Remove identifier" }), 2));

    fireEvent.click(within(d).getByRole("button", { name: "Add" }));

    await waitFor(() => expect(api.called("POST /cop/systems")).toHaveLength(1));
    expect((api.called("POST /cop/systems")[0]?.body as { identifiers: unknown }).identifiers).toEqual([
      { type: "domain", value: "gw-02.corp.example" },
    ]);
  });

  it("keeps the dialog open and shows the validation message when adding is refused", async () => {
    await openSystems({
      "POST /cop/systems": reply(422, { detail: [{ loc: ["body", "label"], msg: "Label is too long" }] }),
    });
    fireEvent.click(screen.getByRole("button", { name: "New COP system" }));
    fireEvent.change(fieldControl(dialog(), "Label"), { target: { value: "X".repeat(301) } });

    fireEvent.click(within(dialog()).getByRole("button", { name: "Add" }));

    expect(await screen.findByText("Label is too long")).toBeInTheDocument();
    expect(within(dialog()).getByRole("button", { name: "Add" })).toBeEnabled();
  });

  it("opens a system with its values and identifiers, and saves the changes", async () => {
    const api = await openSystems({ "PATCH /cop/systems/:id": dc });
    fireEvent.click(await screen.findByRole("button", { name: `Edit ${dc.label}` }));
    const d = dialog();
    expect(within(d).getByRole("heading", { name: `Edit ${dc.label}` })).toBeInTheDocument();
    expect(fieldControl(d, "Owner")).toHaveValue(dc.owner);
    expect(d).toHaveTextContent(dc.identifiers.map((i) => `${typeLabel(i.type)}: ${i.value}`).join(" · "));
    expect(within(d).queryByRole("textbox", { name: "Identifier value" })).not.toBeInTheDocument();

    fireEvent.change(fieldControl(d, "Layer"), { target: { value: "red_infra" } });
    fireEvent.change(fieldControl(d, "Device"), { target: { value: "server" } });
    fireEvent.click(within(d).getByRole("button", { name: "Save" }));

    expect(await screen.findByText("COP system updated")).toBeInTheDocument();
    expect(api.called(`PATCH /cop/systems/${dc.id}`)[0]?.body).toEqual({
      label: dc.label,
      kind: dc.kind,
      device_type: "server",
      band: dc.band,
      role: dc.role,
      owner: dc.owner,
      criticality: dc.criticality,
      zone: "",
      layer: "red_infra",
      identifiers: [],
    });
  });

  it("keeps the dialog open and shows why when an identifier names another COP system", async () => {
    await openSystems({
      "PATCH /cop/systems/:id": reply(409, { detail: "10.4.1.10 already names FS-01" }),
    });
    fireEvent.click(await screen.findByRole("button", { name: `Edit ${dc.label}` }));
    fireEvent.click(within(dialog()).getByRole("button", { name: "Add identifier" }));
    fireEvent.change(within(dialog()).getByRole("textbox", { name: "Identifier value" }), {
      target: { value: "10.4.1.10" },
    });

    fireEvent.click(within(dialog()).getByRole("button", { name: "Save" }));

    expect(await screen.findByText("10.4.1.10 already names FS-01")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("closes without saving on Cancel", async () => {
    const api = await openSystems();
    fireEvent.click(await screen.findByRole("button", { name: `Edit ${dc.label}` }));

    fireEvent.click(within(dialog()).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(api.calls.filter((c) => c.method !== "GET")).toEqual([]);
  });
});

describe("COP systems: retiring and unlinking", () => {
  it("retires a system after confirming", async () => {
    const api = await openSystems({ "PATCH /cop/systems/:id": {} });
    fireEvent.click(await screen.findByRole("button", { name: `Retire ${dc.label}` }));
    expect(within(dialog()).getByRole("heading", { name: `Retire ${dc.label}?` })).toBeInTheDocument();

    fireEvent.click(within(dialog()).getByRole("button", { name: "Retire" }));

    expect(await screen.findByText(`${dc.label} retired`)).toBeInTheDocument();
    expect(api.called(`PATCH /cop/systems/${dc.id}`)[0]?.body).toEqual({ retired: true });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("keeps the retire dialog open with the reason when retiring fails", async () => {
    await openSystems({ "PATCH /cop/systems/:id": reply(409, { detail: "The system is in an open release" }) });
    fireEvent.click(await screen.findByRole("button", { name: `Retire ${dc.label}` }));

    fireEvent.click(within(dialog()).getByRole("button", { name: "Retire" }));

    expect(await within(dialog()).findByRole("alert")).toHaveTextContent("The system is in an open release");
  });

  it("unlinks a team system after confirming, naming its workspace", async () => {
    const api = await openSystems({ "DELETE /cop/links/:id": {} });
    fireEvent.click(await screen.findByRole("button", { name: `Unlink ${team.label} (${team.workspace_name})` }));
    expect(dialog()).toHaveTextContent(`${team.workspace_name}'s system stays on its map`);

    fireEvent.click(within(dialog()).getByRole("button", { name: "Unlink" }));

    expect(await screen.findByText("Unlinked")).toBeInTheDocument();
    expect(api.called(`DELETE /cop/links/${team.system_id}`)).toHaveLength(1);
  });

  it("keeps the unlink dialog open with the reason when unlinking fails", async () => {
    await openSystems({ "DELETE /cop/links/:id": reply(404, { detail: "Link not found" }) });
    fireEvent.click(await screen.findByRole("button", { name: `Unlink ${team.label} (${team.workspace_name})` }));

    fireEvent.click(within(dialog()).getByRole("button", { name: "Unlink" }));

    expect(await within(dialog()).findByRole("alert")).toHaveTextContent("Link not found");
  });
});
