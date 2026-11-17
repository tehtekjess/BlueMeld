import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { nth, reply } from "../../test/render";
import type { SystemHub } from "@shared/types";
import { hubOf, mockSystemsApi, recordedHub, renderPanel, systemNamed } from "./systemsTestKit";

const hub = recordedHub;
const address = hub.identifiers.find((i) => i.type === "ip")!;
const hostname = hub.identifiers.find((i) => i.type === "host")!;
// a hypervisor and the two web servers that run on it
const esx = systemNamed("ESX-01");
const web = systemNamed("WEB-01");
const web2 = systemNamed("WEB-02");
const ref = (s: { id: string; label: string; kind: string; band: SystemHub["band"] }) => ({
  id: s.id,
  label: s.label,
  kind: s.kind,
  band: s.band,
});
const esxHub = hubOf(esx, { guests: [ref(web), ref(web2)] });
const webHub = hubOf(web, { runs_on: ref(esx) });
const fs = systemNamed("FS-01");
// the system a split makes: this system's address, moved out
const twin: SystemHub = { ...hubOf(hub), id: `${hub.id}-2`, requested_id: `${hub.id}-2`, label: address.value };

/** Open `s` in the panel; the other systems here open too. */
async function openHub(s: SystemHub, routes: Record<string, unknown> = {}) {
  const api = mockSystemsApi([s, hub, esxHub, webHub, hubOf(fs), hubOf(web2), twin], routes);
  renderPanel({ open: s.id });
  await screen.findByRole("dialog", { name: `System ${s.label}` });
  return api;
}

const option = (label: string) => screen.findByRole("option", { name: new RegExp(`^${label}\\b`) });

describe("system details: runs on", () => {
  it("picks the host a system runs on", async () => {
    const api = await openHub(hub, { "PATCH /systems/:id": {} });
    expect(screen.getByText("Not a guest of another system.")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Pick a host" }));
    expect(screen.getByRole("heading", { name: `What does ${hub.label} run on?` })).toBeInTheDocument();
    await userEvent.click(await option(esx.label));

    await waitFor(() => expect(api.called(`PATCH /systems/${hub.id}`)).toHaveLength(1));
    expect(nth(api.called(`PATCH /systems/${hub.id}`), 0).body).toEqual({ runs_on_id: esx.id });
    expect(screen.queryByRole("heading", { name: `What does ${hub.label} run on?` })).not.toBeInTheDocument();
  });

  it("does not offer the system itself or its guests as its host", async () => {
    await openHub(esxHub);

    await userEvent.click(screen.getByRole("button", { name: "Pick a host" }));

    expect(await option(fs.label)).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: new RegExp(`^${esx.label}\\b`) })).not.toBeInTheDocument();
    expect(screen.queryByRole("option", { name: new RegExp(`^${web.label}\\b`) })).not.toBeInTheDocument();
  });

  it("shows the host, marks it in the picker, and opens it", async () => {
    await openHub(webHub);
    const section = screen.getByText("Runs on").closest("section")!;
    await userEvent.click(within(section).getByRole("button", { name: "Change host" }));
    expect(await option(esx.label)).toHaveAttribute("aria-selected", "true");
    await userEvent.click(screen.getByRole("button", { name: "Close" }));

    await userEvent.click(within(section).getByRole("button", { name: esx.label }));

    expect(await screen.findByRole("dialog", { name: `System ${esx.label}` })).toBeInTheDocument();
  });

  it("clears the host", async () => {
    const api = await openHub(webHub, { "PATCH /systems/:id": {} });

    await userEvent.click(screen.getByRole("button", { name: "Clear" }));

    await waitFor(() => expect(api.called(`PATCH /systems/${web.id}`)).toHaveLength(1));
    expect(nth(api.called(`PATCH /systems/${web.id}`), 0).body).toEqual({ runs_on_id: null });
  });

  it("clears the host once when Clear is clicked again before the system reloads (regression: each click sent it again)", async () => {
    const loads = vi
      .fn()
      .mockReturnValueOnce(webHub)
      .mockReturnValue(new Promise(() => undefined));
    const api = await openHub(webHub, { "GET /systems/:id": loads, "PATCH /systems/:id": {} });
    const clear = screen.getByRole("button", { name: "Clear" });

    fireEvent.click(clear);
    fireEvent.click(clear);
    await waitFor(() => expect(loads.mock.calls.length).toBeGreaterThan(1));
    fireEvent.click(clear);

    expect(api.called(`PATCH /systems/${web.id}`)).toHaveLength(1);
    expect(clear).toBeDisabled();
  });

  it("says why the host could not be set", async () => {
    await openHub(webHub, { "PATCH /systems/:id": reply(422, { detail: "A system cannot run on its own guest" }) });

    await userEvent.click(screen.getByRole("button", { name: "Clear" }));

    expect(await screen.findByText("A system cannot run on its own guest")).toBeInTheDocument();
  });

  it("lists the guests running on a host, each of which opens", async () => {
    await openHub(esxHub);
    expect(screen.getByText("Guests running on it")).toBeInTheDocument();
    expect(screen.getByTitle(`${web2.label} (Virtual machine)`)).toBeInTheDocument();

    await userEvent.click(screen.getByTitle(`${web.label} (Virtual machine)`));

    expect(await screen.findByRole("dialog", { name: `System ${web.label}` })).toBeInTheDocument();
  });
});

describe("system details: merge into another system", () => {
  async function pickTarget(routes: Record<string, unknown> = {}) {
    const api = await openHub(hub, routes);
    await userEvent.click(screen.getByRole("button", { name: "Merge into…" }));
    expect(
      screen.getByText(`Pick the system ${hub.label} really is. You choose which one to keep next.`),
    ).toBeVisible();
    await userEvent.click(await option(fs.label));
    return api;
  }

  it("keeps the system picked by default, and opens it after the merge", async () => {
    const api = await pickTarget({ "POST /systems/:id/merge": {} });
    expect(screen.getByRole("radio", { name: new RegExp(fs.label) })).toBeChecked();

    await userEvent.click(screen.getByRole("button", { name: `Merge 1 into ${fs.label}` }));

    expect(await screen.findByText(`${hub.label} merged into ${fs.label}`)).toBeInTheDocument();
    expect(nth(api.called(`POST /systems/${fs.id}/merge`), 0).body).toEqual({ system_ids: [hub.id] });
    expect(await screen.findByRole("dialog", { name: `System ${fs.label}` })).toBeInTheDocument();
  });

  it("keeps this system instead when it is picked", async () => {
    const api = await pickTarget({ "POST /systems/:id/merge": {} });

    await userEvent.click(screen.getByRole("radio", { name: new RegExp(hub.label) }));
    await userEvent.click(screen.getByRole("button", { name: `Merge 1 into ${hub.label}` }));

    await waitFor(() => expect(api.called(`POST /systems/${hub.id}/merge`)).toHaveLength(1));
    expect(nth(api.called(`POST /systems/${hub.id}/merge`), 0).body).toEqual({ system_ids: [fs.id] });
  });

  it("keeps the dialog open and says why when the merge fails", async () => {
    await pickTarget({ "POST /systems/:id/merge": reply(409, { detail: "FS-01 was merged already" }) });

    await userEvent.click(screen.getByRole("button", { name: `Merge 1 into ${fs.label}` }));

    expect(await screen.findByText("FS-01 was merged already")).toBeInTheDocument();
    expect(screen.getByRole("radiogroup", { name: "System to keep" })).toBeInTheDocument();
  });

  it("merges nothing on Cancel", async () => {
    const api = await pickTarget();

    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
    expect(api.calls.filter((c) => c.method === "POST")).toHaveLength(0);
  });
});

describe("system details: split", () => {
  const splitDialog = () =>
    screen.getByRole("heading", { name: `Split ${hub.label}` }).closest<HTMLElement>("[role=dialog]")!;
  const box = (value: string) => within(splitDialog()).getByLabelText(value, { exact: false });
  const moveButton = (n: string) => screen.getByRole("button", { name: `Move ${n} to a new system` });

  async function openSplit(routes: Record<string, unknown> = {}) {
    const api = await openHub(hub, routes);
    await userEvent.click(screen.getByRole("button", { name: "Split…" }));
    expect(screen.getByRole("heading", { name: `Split ${hub.label}` })).toBeInTheDocument();
    return api;
  }

  it("needs two identifiers to split", async () => {
    await openHub({ ...hub, identifiers: [hostname] });

    expect(screen.getByRole("button", { name: "Split…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Split…" })).toHaveAttribute(
      "title",
      "Split needs at least two identifiers",
    );
  });

  it("moves the picked identifiers to a new system with the given name, and opens it", async () => {
    const api = await openSplit({ "POST /systems/:id/split": { original: hub, new: twin } });
    await userEvent.click(box(address.value));
    await userEvent.type(screen.getByPlaceholderText(address.value), "WKS-FIN-07 second NIC");

    await userEvent.click(moveButton("1 identifier"));

    expect(await screen.findByText(`${twin.label} is now a separate system`)).toBeInTheDocument();
    expect(nth(api.called(`POST /systems/${hub.id}/split`), 0).body).toEqual({
      observable_ids: [address.observable_id],
      label: "WKS-FIN-07 second NIC",
    });
    expect(await screen.findByRole("dialog", { name: `System ${twin.label}` })).toBeInTheDocument();
  });

  it("leaves the new system's name to the server when none is given", async () => {
    const api = await openSplit({ "POST /systems/:id/split": { original: hub, new: twin } });
    await userEvent.click(box(address.value));

    await userEvent.click(moveButton("1 identifier"));

    await waitFor(() => expect(api.called(`POST /systems/${hub.id}/split`)).toHaveLength(1));
    expect(nth(api.called(`POST /systems/${hub.id}/split`), 0).body).toEqual({
      observable_ids: [address.observable_id],
    });
  });

  it("will not move before an identifier is picked", async () => {
    await openSplit();

    expect(moveButton("0 identifiers")).toBeDisabled();
  });

  it("will not move every identifier, which would leave nothing behind", async () => {
    await openSplit();
    await userEvent.click(box(hostname.value));

    await userEvent.click(box(address.value));

    expect(moveButton("2 identifiers")).toBeDisabled();
  });

  it("drops an identifier that is ticked again", async () => {
    await openSplit();
    await userEvent.click(box(address.value));

    await userEvent.click(box(address.value));

    expect(box(address.value)).not.toBeChecked();
    expect(moveButton("0 identifiers")).toBeDisabled();
  });

  it("keeps the dialog open and says why when the split fails", async () => {
    await openSplit({ "POST /systems/:id/split": reply(409, { detail: "The system changed: reload it" }) });
    await userEvent.click(box(hostname.value));

    await userEvent.click(moveButton("1 identifier"));

    expect(await screen.findByText("The system changed: reload it")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: `Split ${hub.label}` })).toBeInTheDocument();
  });

  it("splits nothing on Cancel", async () => {
    const api = await openSplit();

    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("heading", { name: `Split ${hub.label}` })).not.toBeInTheDocument();
    expect(api.calls.filter((c) => c.method === "POST")).toHaveLength(0);
  });
});
