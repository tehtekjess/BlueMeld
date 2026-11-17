import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { failOnce, nth, renderPage, reply } from "../../test/render";
import type { SystemHub } from "@shared/types";
import { useSystemPanel, type SystemSeed } from "./context";
import { SystemPanelProvider } from "./SystemPanel";
import { WS, hubOf, mockSystemsApi, recordedHub, recordedSystems, renderPanel, systemNamed } from "./systemsTestKit";

// the system the form adds, and one whose identifier it may collide with
const created: SystemHub = {
  ...hubOf(recordedHub),
  id: `${recordedHub.id}-new`,
  requested_id: `${recordedHub.id}-new`,
  label: "JUMP-01",
};
const other = systemNamed("FS-01");
const taken = nth(other.identifiers, 0);
const host = systemNamed("ESX-01");
const createPath = `POST /workspaces/${WS}/systems`;

async function openForm(seed?: SystemSeed, routes: Record<string, unknown> = {}) {
  const api = mockSystemsApi([created, hubOf(other)], { "POST /workspaces/:ws/systems": created, ...routes });
  renderPanel({ seed });
  await userEvent.click(screen.getByRole("button", { name: "New system" }));
  const form = screen.getByRole("dialog", { name: "New system" });
  return { api, form };
}

/** The control under a visible field label. */
const field = (label: string) => screen.getByText(label, { selector: "label" }).parentElement!;
const valueBox = () => screen.getByRole("textbox", { name: "Identifier value" });
const typeMenu = () => screen.getByRole("combobox", { name: "Identifier type" });
const nameBox = () => within(field("Name")).getByRole("textbox");
const addButton = () => screen.getByRole("button", { name: "Add system" });
const creates = (api: Awaited<ReturnType<typeof openForm>>["api"]) => api.called(createPath);

describe("new system: the form", () => {
  it("opens with the focus on the identifier, and gives it back to the opener on Cancel", async () => {
    await openForm();
    expect(valueBox()).toHaveFocus();

    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog", { name: "New system" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New system" })).toHaveFocus();
  });

  it("closes with Escape", async () => {
    await openForm();

    await userEvent.keyboard("{Escape}");

    expect(screen.queryByRole("dialog", { name: "New system" })).not.toBeInTheDocument();
  });

  it.each([
    ["nothing", ""],
    ["only spaces", "   "],
  ])("adds nothing when the name and identifier are %s", async (_case, typed) => {
    await openForm();

    await userEvent.type(nameBox(), `${typed}x{Backspace}`);

    expect(addButton()).toBeDisabled();
  });

  it("starts from the identifier a page passed in, with its type", async () => {
    await openForm({ type: "ip", value: "10.9.1.10", label: "NEW-SRV-01" });

    expect(valueBox()).toHaveValue("10.9.1.10");
    expect(nameBox()).toHaveValue("NEW-SRV-01");
    expect(typeMenu()).toHaveValue("ip");
  });

  it("keeps the type a page passed in when the value is edited", async () => {
    await openForm({ type: "ip", value: "10.9.1.10" });

    await userEvent.clear(valueBox());
    await userEvent.type(valueBox(), "jump-01.corp.example");

    expect(typeMenu()).toHaveValue("ip");
  });

  it.each([
    ["a type that cannot name a system", { type: "url", value: "cdn-update-service.net" }, "domain"],
    ["no type", { value: "00:1a:2b:3c:4d:5e" }, "mac"],
    ["nothing", {}, "host"],
  ])("guesses the identifier's type from a seed with %s", async (_case, seed, type) => {
    await openForm(seed);

    expect(typeMenu()).toHaveValue(type);
  });

  it("guesses the type of what is typed until a type is picked", async () => {
    await openForm({ type: "url", value: "cdn-update-service.net" });
    await userEvent.clear(valueBox());
    await userEvent.type(valueBox(), "10.9.1.10");
    expect(typeMenu()).toHaveValue("ip");

    await userEvent.selectOptions(typeMenu(), "Hostname");
    await userEvent.type(valueBox(), "1");

    expect(typeMenu()).toHaveValue("host");
  });

  it("suggests the identifier as the name", async () => {
    await openForm();

    await userEvent.type(valueBox(), "10.9.1.10");

    expect(nameBox()).toHaveAttribute("placeholder", "10.9.1.10");
  });

  it.each([
    ["Automatic", "Worked out from your subnets and the address."],
    ["Red", "Set by hand: stays put when subnets change."],
  ])("explains the %s space", async (band, hint) => {
    await openForm();

    await userEvent.click(within(field("Space")).getByRole("tab", { name: band }));

    expect(field("Space")).toHaveTextContent(hint);
  });

  it("says the systems failed to load instead of offering no host", async () => {
    await openForm({}, { "GET /workspaces/:ws/systems": reply(500, { detail: "Server error" }) });

    const error = await within(field("Runs on (optional)")).findByTestId("load-error");

    expect(error).toHaveTextContent("Could not load the systems");
    expect(error).toHaveTextContent("Server error");
    expect(within(field("Runs on (optional)")).queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("loads the systems again on Try again and offers them as hosts", async () => {
    const { api } = await openForm({}, { "GET /workspaces/:ws/systems": failOnce(recordedSystems) });
    const error = await within(field("Runs on (optional)")).findByTestId("load-error");

    await userEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await within(field("Runs on (optional)")).findByRole("option", { name: host.label })).toBeInTheDocument();
    expect(api.called(`GET /workspaces/${WS}/systems`)).toHaveLength(2);
  });
});

describe("new system: adding it", () => {
  it("adds a system named only by its name, and opens it", async () => {
    const { api } = await openForm();
    await userEvent.type(nameBox(), "JUMP-01");

    await userEvent.click(addButton());

    expect(await screen.findByText("JUMP-01 added")).toBeInTheDocument();
    expect(nth(creates(api), 0).body).toEqual({
      label: "JUMP-01",
      kind: "host",
      device_type: "",
      role: "",
      notes: "",
      identifiers: [],
    });
    expect(await screen.findByRole("dialog", { name: `System ${created.label}` })).toBeInTheDocument();
  });

  it("adds a system named only by its trimmed identifier, leaving the name to the server", async () => {
    const { api } = await openForm();
    await userEvent.type(valueBox(), " 10.9.1.10 ");

    await userEvent.click(addButton());

    await waitFor(() => expect(creates(api)).toHaveLength(1));
    expect(nth(creates(api), 0).body).toEqual({
      kind: "host",
      device_type: "",
      role: "",
      notes: "",
      identifiers: [{ type: "ip", value: "10.9.1.10" }],
    });
  });

  it("sends everything filled in: kind, device, space, role, host and notes", async () => {
    const { api } = await openForm({ value: "JUMP-01" });
    await userEvent.selectOptions(within(field("Kind")).getByRole("combobox"), "Virtual machine");
    await userEvent.selectOptions(within(field("Device")).getByRole("combobox"), "Firewall");
    await userEvent.click(within(field("Space")).getByRole("tab", { name: "Blue" }));
    await userEvent.type(within(field("Role")).getByRole("textbox"), "Jump host");
    await userEvent.selectOptions(within(field("Runs on (optional)")).getByRole("combobox"), host.label);
    await userEvent.type(within(field("Notes")).getByRole("textbox"), "Built for the incident");

    await userEvent.click(addButton());

    await waitFor(() => expect(creates(api)).toHaveLength(1));
    expect(nth(creates(api), 0).body).toEqual({
      kind: "vm",
      device_type: "firewall",
      band: "blue",
      role: "Jump host",
      notes: "Built for the incident",
      runs_on_id: host.id,
      identifiers: [{ type: "host", value: "JUMP-01" }],
    });
  });

  it("refuses an IP address that is no address before sending it, and keeps the form", async () => {
    const { api } = await openForm();
    await userEvent.selectOptions(typeMenu(), "IP address");
    await userEvent.type(valueBox(), "10.4.2.300");

    await userEvent.click(addButton());

    expect(await screen.findByText("10.4.2.300 is not an IPv4 or IPv6 address, or a CIDR range")).toBeInTheDocument();
    expect(creates(api)).toHaveLength(0);
    expect(valueBox()).toHaveValue("10.4.2.300");
  });

  it("keeps the form and says why when the system could not be added", async () => {
    await openForm({}, { "POST /workspaces/:ws/systems": reply(403, { detail: "Viewers may not add systems" }) });
    await userEvent.type(nameBox(), "JUMP-01");

    await userEvent.click(addButton());

    expect(await screen.findByText("Viewers may not add systems")).toBeInTheDocument();
    expect(nameBox()).toHaveValue("JUMP-01");
  });
});

describe("new system: an identifier that already names a system", () => {
  const conflict = reply(409, {
    message: `${taken.value} already identifies ${other.label}`,
    system: { id: other.id, label: other.label },
    value: taken.value,
    observable_id: taken.observable_id,
    offer: "merge",
  });

  async function addTaken() {
    const out = await openForm({ value: taken.value }, { "POST /workspaces/:ws/systems": conflict });
    await userEvent.click(addButton());
    await screen.findByText(/already identifies/);
    return out;
  }

  it("names the system it already identifies, and opens it", async () => {
    await addTaken();
    expect(screen.getByText(/already identifies/).closest("div")).toHaveTextContent(
      `${taken.value} already identifies ${other.label}.`,
    );

    await userEvent.click(screen.getByRole("button", { name: `Open ${other.label}` }));

    expect(await screen.findByRole("dialog", { name: `System ${other.label}` })).toBeInTheDocument();
  });

  it("drops the warning once the identifier is edited", async () => {
    await addTaken();

    await userEvent.type(valueBox(), "-2");

    expect(screen.queryByText(/already identifies/)).not.toBeInTheDocument();
  });
});

describe("new system: opened again for another value", () => {
  /** Two values tagged one after the other, each "New system named by …" (the form stays open between). */
  function TwoSeeds() {
    const panel = useSystemPanel();
    return (
      <>
        <button onClick={() => panel.create({ type: "ip", value: "10.4.2.18" })}>New system for the first</button>
        <button onClick={() => panel.create({ type: "host", value: "wks-hr-02" })}>New system for the second</button>
      </>
    );
  }

  it("starts the form from the second value, not the first's (regression W2-FA class: the first value stayed)", async () => {
    mockSystemsApi([created, hubOf(other)], { "POST /workspaces/:ws/systems": created });
    renderPage(
      <SystemPanelProvider wsId={WS}>
        <TwoSeeds />
      </SystemPanelProvider>,
      { path: "/w/:wsId", url: `/w/${WS}` },
    );
    await userEvent.click(screen.getByRole("button", { name: "New system for the first" }));
    expect(valueBox()).toHaveValue("10.4.2.18");

    await userEvent.click(screen.getByRole("button", { name: "New system for the second" }));

    expect(valueBox()).toHaveValue("wks-hr-02");
    expect(typeMenu()).toHaveValue("host");
  });
});
