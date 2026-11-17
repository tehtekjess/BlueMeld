import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { mockApi, nth, renderPage, reply } from "../../test/render";
import type { ListKind } from "./fields";
import { RowForm } from "./RowForm";
import type { EnvRow } from "./types";
import { recordedEnv, recordedSystems, systemNamed, WS } from "./envTestKit";

const service = nth(recordedEnv.services, 0);
const baseline = nth(recordedEnv.baselines, 0);

function setup(kind: ListKind, row: EnvRow | null, routes: Record<string, unknown> = {}) {
  const api = mockApi({
    "POST /workspaces/:ws/environment/:kind": {},
    "PATCH /workspaces/:ws/environment/:kind/:id": {},
    ...routes,
  });
  const onClose = vi.fn();
  const onSaved = vi.fn();
  renderPage(<RowForm wsId={WS} kind={kind} row={row} systems={recordedSystems} onClose={onClose} onSaved={onSaved} />);
  return { api, onClose, onSaved, dialog: screen.getByRole("dialog") };
}

/** The control under a form label. */
function control(dialog: HTMLElement, text: string, role: "textbox" | "checkbox" | "combobox" = "textbox") {
  return within(within(dialog).getByText(text, { selector: "label" }).parentElement!).getByRole(role);
}

describe("environment row form", () => {
  it.each<[ListKind, string, string]>([
    ["subnets", "CIDR", "textbox"],
    ["subnets", "Space", "combobox"],
    ["trusts", "From", "combobox"],
    ["baselines", "Normal behaviour", "textbox"],
  ])("names each %s field from its label: %s (regression: the label named nothing)", (kind, label, role) => {
    const { dialog } = setup(kind, null);

    expect(within(dialog).getByLabelText(label)).toBe(within(dialog).getByRole(role, { name: label }));
  });

  it("starts a new subnet in blue space", () => {
    const { dialog } = setup("subnets", null);

    expect(within(dialog).getByRole("heading", { name: "Add subnet" })).toBeInTheDocument();
    expect(control(dialog, "Space", "combobox")).toHaveDisplayValue("Blue (our network)");
  });

  it("offers a subnet the three spaces, ours first", () => {
    const { dialog } = setup("subnets", null);

    const spaces = within(control(dialog, "Space", "combobox"))
      .getAllByRole("option")
      .map((o) => o.textContent);

    expect(spaces).toEqual(["Blue (our network)", "Grey (outside)", "Red (attacker)"]);
  });

  it.each([
    ["red", "Red (attacker)"],
    ["grey", "Grey (outside)"],
  ])("adds a subnet in %s space", async (band, label) => {
    const { api, dialog, onClose, onSaved } = setup("subnets", null);
    fireEvent.change(control(dialog, "CIDR"), { target: { value: "203.0.113.0/24" } });
    fireEvent.change(control(dialog, "Space", "combobox"), { target: { value: band } });
    expect(control(dialog, "Space", "combobox")).toHaveDisplayValue(label);

    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(nth(api.called(`POST /workspaces/${WS}/environment/subnets`), 0).body).toEqual({
      cidr: "203.0.113.0/24",
      name: "",
      band,
      notes: "",
    });
  });

  it("shows an existing subnet's space", () => {
    const red: EnvRow = { ...nth(recordedEnv.subnets, 0), band: "red", is_blue: false };

    const { dialog } = setup("subnets", red);

    expect(control(dialog, "Space", "combobox")).toHaveDisplayValue("Red (attacker)");
  });

  it("starts any other new row empty", () => {
    const { dialog } = setup("services", null);

    expect(within(dialog).getByRole("heading", { name: "Add service" })).toBeInTheDocument();
    expect(control(dialog, "System", "combobox")).toHaveValue("");
    expect(control(dialog, "Service")).toHaveValue("");
  });

  it("offers the workspace's systems sorted by name, with their roles", () => {
    const { dialog } = setup("services", service);

    const names = within(control(dialog, "System", "combobox"))
      .getAllByRole("option")
      .map((o) => o.textContent);

    expect(names).toHaveLength(recordedSystems.length + 1);
    expect(names.slice(0, 4)).toEqual(["—", "192.0.2.200", "198.51.100.23", "198.51.100.7"]);
    expect(names).toContain("DC-01 · Domain controller");
  });

  it("sorts system names without regard to case", () => {
    const { dialog } = setup("services", service);

    const names = within(control(dialog, "System", "combobox"))
      .getAllByRole("option")
      .map((o) => o.textContent);

    expect(names.indexOf("cdn-update-service.net")).toBeLessThan(names.indexOf("CORE-SW-01 · Core switch"));
  });

  it("edits a service's system and port, keeping its other fields", async () => {
    const { api, dialog } = setup("services", service);
    const dc = systemNamed("DC-01");
    fireEvent.change(control(dialog, "System", "combobox"), { target: { value: dc.id } });
    fireEvent.change(control(dialog, "Port"), { target: { value: "636" } });

    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(api.called(`PATCH /workspaces/${WS}/environment/services/${service.id}`)).toHaveLength(1),
    );
    expect(nth(api.called(`PATCH /workspaces/${WS}/environment/services/${service.id}`), 0).body).toEqual({
      name: service.name,
      system_id: dc.id,
      port: "636",
      notes: service.notes,
    });
  });

  it("saves a cleared system as no system", async () => {
    const { api, dialog } = setup("services", service);
    fireEvent.change(control(dialog, "System", "combobox"), { target: { value: "" } });

    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(api.called(`PATCH /workspaces/${WS}/environment/services/${service.id}`)).toHaveLength(1),
    );
    expect(nth(api.called(`PATCH /workspaces/${WS}/environment/services/${service.id}`), 0).body).toMatchObject({
      system_id: null,
    });
  });

  it("describes a baseline's normal behaviour in a text area", async () => {
    const { api, dialog } = setup("baselines", baseline);
    const text = control(dialog, "Normal behaviour");
    expect(text.tagName).toBe("TEXTAREA");
    expect(text).toHaveValue(baseline.text as string);
    fireEvent.change(text, { target: { value: "Quiet outside office hours." } });

    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(api.called(`PATCH /workspaces/${WS}/environment/baselines/${baseline.id}`)).toHaveLength(1),
    );
    expect(nth(api.called(`PATCH /workspaces/${WS}/environment/baselines/${baseline.id}`), 0).body).toEqual({
      system_id: baseline.system_id,
      text: "Quiet outside office hours.",
    });
  });

  it("keeps the form open and says why when the save is refused", async () => {
    const { dialog, onClose, onSaved } = setup("subnets", null, {
      "POST /workspaces/:ws/environment/:kind": reply(422, { detail: "Not a network address: 10.9" }),
    });
    fireEvent.change(control(dialog, "CIDR"), { target: { value: "10.9" } });

    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Not a network address: 10.9")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Save" })).toBeEnabled();
    expect(control(dialog, "CIDR")).toHaveValue("10.9");
    expect(onSaved).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("sends one save for a double click", async () => {
    const { api, dialog } = setup("subnets", null, {
      "POST /workspaces/:ws/environment/:kind": () => new Promise(() => undefined),
    });
    const save = within(dialog).getByRole("button", { name: "Save" });

    fireEvent.click(save);
    fireEvent.click(save);

    await waitFor(() => expect(save).toBeDisabled());
    expect(api.called(`POST /workspaces/${WS}/environment/subnets`)).toHaveLength(1);
  });

  it("closes without saving on Cancel", () => {
    const { api, dialog, onClose } = setup("trusts", nth(recordedEnv.trusts, 0));

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(api.calls).toEqual([]);
  });
});
