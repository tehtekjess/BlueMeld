import { describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { nth, reply } from "../../test/render";
import hub from "../../test/fixtures/api/system-hub.json";
import type { EnvRow } from "./types";
import { recordedEnv, renderEnvironment, systemLabel as label, WS } from "./envTestKit";

const subnet = nth(recordedEnv.subnets, 0);
const service = nth(recordedEnv.services, 0);
const trust = nth(recordedEnv.trusts, 0);
const baseline = nth(recordedEnv.baselines, 0);

async function openTab(name: string) {
  fireEvent.click(await screen.findByRole("tab", { name: new RegExp(`^${name}`) }));
}

/** The text box, checkbox or menu under a form label. */
function control(dialog: HTMLElement, text: string, role: "textbox" | "checkbox" | "combobox" = "textbox") {
  return within(within(dialog).getByText(text, { selector: "label" }).parentElement!).getByRole(role);
}

describe("environment lists", () => {
  it.each([
    ["Subnets", ["CIDR", "Name", "Space", "Notes"], `${subnet.cidr}${subnet.name}`],
    ["Services", ["Service", "System", "Port", "Notes"], `${service.name}${label(service.system_id)}${service.port}`],
    ["Trusts", ["From", "To", "Kind of trust", "Notes"], `${label(trust.from_system_id)}${label(trust.to_system_id)}`],
    ["Baselines", ["System", "Normal behaviour"], `${label(baseline.system_id)}${baseline.text}`],
  ])("lists the recorded %s with their columns", async (tab, columns, firstCells) => {
    renderEnvironment();

    await openTab(tab);

    const table = screen.getByRole("table");
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((h) => h.textContent),
    ).toEqual([...columns, ""]);
    expect(nth(within(table).getAllByRole("row"), 1).textContent).toContain(firstCells);
  });

  it("names the systems a trust joins", async () => {
    renderEnvironment();

    await openTab("Trusts");

    const row = screen.getByRole("row", { name: new RegExp(String(trust.label)) });
    expect(within(row).getByRole("button", { name: label(trust.from_system_id) })).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: label(trust.to_system_id) })).toBeInTheDocument();
  });

  it.each([
    ["blue", "Blue (our network)"],
    ["grey", "Grey (outside)"],
    ["red", "Red (attacker)"],
  ])("shows a subnet in %s space as %j", async (band, label) => {
    const row: EnvRow = { ...subnet, band, is_blue: band === "blue" };
    renderEnvironment({ "GET /workspaces/:ws/environment": { ...recordedEnv, subnets: [row] } });

    await openTab("Subnets");

    expect(within(screen.getByRole("row", { name: new RegExp(String(subnet.cidr)) })).getByText(label)).toBeVisible();
  });

  it("names a system that was merged away or removed instead of showing its id", async () => {
    const orphan = { ...service, system_id: "sys_gone" };
    renderEnvironment({ "GET /workspaces/:ws/environment": { ...recordedEnv, services: [orphan] } });

    await openTab("Services");

    expect(screen.getByRole("button", { name: "(merged or removed)" })).toBeInTheDocument();
  });

  it("leaves the system cell empty for a row with no system", async () => {
    renderEnvironment({
      "GET /workspaces/:ws/environment": { ...recordedEnv, services: [{ ...service, system_id: null }] },
    });

    await openTab("Services");

    const row = screen.getByRole("row", { name: new RegExp(String(service.name)) });
    expect(
      within(row)
        .getAllByRole("button")
        .map((b) => b.getAttribute("aria-label")),
    ).toEqual(["Delete"]);
  });

  it.each([
    ["Services", "No services yet", "Add service"],
    ["Trusts", "No trusts yet", "Add trust"],
  ])("shows an empty %s list with a way to add the first row", async (tab, empty, add) => {
    renderEnvironment({
      "GET /workspaces/:ws/environment": { ...recordedEnv, services: [], trusts: [] },
    });

    await openTab(tab);

    expect(screen.getByText(empty)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: add })).toBeInTheDocument();
  });

  it("opens the system's panel from a baseline without opening the row", async () => {
    renderEnvironment();
    await openTab("Baselines");

    fireEvent.click(screen.getByRole("button", { name: hub.label }));

    expect(await screen.findByRole("dialog", { name: `System ${hub.label}` })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Edit baseline" })).not.toBeInTheDocument();
  });

  it("edits a subnet and saves every field of it", async () => {
    const { api } = renderEnvironment({ "PATCH /workspaces/:ws/environment/:kind/:id": {} });
    await openTab("Subnets");
    fireEvent.click(screen.getByRole("row", { name: new RegExp(String(subnet.cidr)) }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "Edit subnet" })).toBeInTheDocument();
    fireEvent.change(control(dialog, "Name"), { target: { value: "Core servers" } });

    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(api.called(`PATCH /workspaces/${WS}/environment/subnets/${subnet.id}`)[0]?.body).toEqual({
      cidr: subnet.cidr,
      name: "Core servers",
      band: "blue",
      notes: subnet.notes,
    });
  });

  it("reloads the environment after a row is saved", async () => {
    const { api } = renderEnvironment({ "POST /workspaces/:ws/environment/:kind": {} });
    await openTab("Subnets");
    fireEvent.click(screen.getByRole("button", { name: "Add subnet" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(control(dialog, "CIDR"), { target: { value: "10.9.0.0/16" } });

    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(api.called(`GET /workspaces/${WS}/environment`).length).toBeGreaterThan(1));
    expect(api.called(`POST /workspaces/${WS}/environment/subnets`)[0]?.body).toEqual({
      cidr: "10.9.0.0/16",
      name: "",
      band: "blue",
      notes: "",
    });
  });

  it.each([
    {
      tab: "Subnets",
      row: subnet,
      text: subnet.cidr,
      title: "Delete this subnet?",
      body: "Systems are re-banded from the subnets that remain.",
    },
    {
      tab: "Services",
      row: service,
      text: service.name,
      title: "Delete this service?",
      body: "It is removed from the environment and the map.",
    },
  ])("deletes a row of $tab after confirming", async ({ tab, row: deleted, text, title, body }) => {
    const { api } = renderEnvironment({ "DELETE /workspaces/:ws/environment/:kind/:id": {} });
    await openTab(tab);
    const row = screen.getByRole("row", { name: new RegExp(String(text)) });
    fireEvent.click(within(row).getByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: title })).toBeInTheDocument();
    expect(within(dialog).getByText(body)).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(api.called(`DELETE /workspaces/${WS}/environment/${tab.toLowerCase()}/${deleted.id}`)).toHaveLength(1);
    await waitFor(() => expect(api.called(`GET /workspaces/${WS}/environment`).length).toBeGreaterThan(1));
  });

  it("keeps the delete confirmation open with the reason when the delete fails", async () => {
    const { api } = renderEnvironment({
      "DELETE /workspaces/:ws/environment/:kind/:id": reply(409, { detail: "Systems still sit in this subnet" }),
    });
    await openTab("Subnets");
    const row = screen.getByRole("row", { name: new RegExp(String(subnet.cidr)) });
    fireEvent.click(within(row).getByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog");

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Systems still sit in this subnet");
    expect(api.called(`GET /workspaces/${WS}/environment`)).toHaveLength(1);
  });

  it("deletes nothing when the confirmation is cancelled", async () => {
    const { api } = renderEnvironment();
    await openTab("Subnets");
    const row = screen.getByRole("row", { name: new RegExp(String(subnet.cidr)) });
    fireEvent.click(within(row).getByRole("button", { name: "Delete" }));

    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(api.calls.filter((c) => c.method === "DELETE")).toEqual([]);
  });
});
