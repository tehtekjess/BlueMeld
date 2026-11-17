import { describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { DEFAULT_LABELS, latestToast, makeMe, mockApi, nth, renderPage, reply, type ApiCall } from "../test/render";
import { obsLabel, typeLabel } from "@shared/observables/labels";
import iocSample from "../test/fixtures/api/intel-iocs.json";
import observable from "../test/fixtures/api/intel-observable.json";
import meIntelLead from "../test/fixtures/api/me-intel-lead.json";
import workspaces from "../test/fixtures/api/workspaces.json";
import type { Me } from "@shared/types";
import { Iocs } from "./Iocs";
import type { IocRow } from "./iocs/data";

const lead = meIntelLead as unknown as Me;
const pending = () => new Promise<never>(() => undefined);
const recorded = iocSample as unknown as IocRow[];
// The demo has confirmed IOCs only: some become candidates the team flagged, one is rejected.
const candidates = recorded
  .slice(0, 3)
  .map((o) => ({ ...o, ioc: "candidate" as const, ioc_by_role: "team", ioc_note: "" }));
const rejected = recorded.slice(3, 4).map((o) => ({ ...o, ioc: "no" as const }));
const confirmed = recorded.slice(4);
const byState: Record<string, IocRow[]> = {
  candidate: candidates,
  yes: confirmed,
  no: rejected,
  "candidate,yes,no": [...candidates, ...confirmed, ...rejected],
};
const other = nth(workspaces, 1);
const elsewhere: IocRow = {
  ...nth(candidates, 0),
  id: "obs_elsewhere",
  value: "198.51.100.99",
  workspace_id: other.id,
  workspace_name: other.name,
};

/** GET /intel/iocs?state=…: the rows in those states. */
const iocs = (call: ApiCall) => byState[call.query.get("state") ?? ""] ?? [];

/** Render the IOC page and wait for its rows. */
async function openIocs(routes: Record<string, unknown> = {}, me: Me = lead) {
  const api = mockApi({
    "GET /intel/iocs": iocs,
    "GET /workspaces": workspaces,
    "POST /observables/:id/ioc": observable,
    "GET /observables/:id": observable,
    ...routes,
  });
  renderPage(<Iocs />, { me, path: "/iocs" });
  await waitFor(() => expect(screen.queryByText("Loading…")).not.toBeInTheDocument());
  return api;
}

const rowOf = (o: IocRow) => screen.getByTitle(o.value).closest("tr")!;
/** The indicators listed, in order (each row starts with its indicator, titled with its value). */
const values = () =>
  screen
    .queryAllByRole("row")
    .slice(1)
    .map((r) => nth(within(r).getAllByRole("button"), 0).getAttribute("title"));
const tab = (name: RegExp) => screen.getByRole("tab", { name });

describe("IOCs: states", () => {
  it("shows Loading while the IOCs load", async () => {
    mockApi({ "GET /intel/iocs": pending, "GET /workspaces": workspaces });
    renderPage(<Iocs />, { me: lead, path: "/iocs" });

    expect(await screen.findByText("Loading…")).toBeInTheDocument();
  });

  it("shows a load error, and loads again on Try again", async () => {
    let fail = true;
    const api = await openIocs({
      "GET /intel/iocs": (c: ApiCall) => (fail ? reply(500, { detail: "Server error" }) : iocs(c)),
    });
    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the IOCs");

    fail = false;
    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findByTitle(nth(candidates, 0).value)).toBeInTheDocument();
    expect(api.called("GET /intel/iocs").length).toBeGreaterThan(2);
  });

  it("says when no candidate waits", async () => {
    await openIocs({ "GET /intel/iocs": [] });

    expect(screen.getByText("No IOC candidates waiting")).toBeInTheDocument();
  });

  it("says a decided tab has none", async () => {
    await openIocs({ "GET /intel/iocs": [] });

    fireEvent.click(tab(/Rejected/));

    expect(await screen.findByText("None here")).toBeInTheDocument();
  });
});

describe("IOCs: the lists", () => {
  it("counts each state on its tab", async () => {
    await openIocs();

    await waitFor(() =>
      expect(tab(/Awaiting confirmation/)).toHaveTextContent(`Awaiting confirmation${candidates.length}`),
    );
    expect(tab(/Confirmed/)).toHaveTextContent(`Confirmed${confirmed.length}`);
    expect(tab(/Rejected/)).toHaveTextContent(`Rejected${rejected.length}`);
  });

  it("lists the candidates the teams flagged, with their type, workspace and boards", async () => {
    await openIocs();

    const o = nth(candidates, 0);
    const row = rowOf(o);
    expect(row).toHaveTextContent(obsLabel(o.type, o.subtype));
    expect(row).toHaveTextContent(o.workspace_name!);
    expect(row).toHaveTextContent("flagged by the team");
    expect(within(row).getByRole("button", { name: "Confirm" })).toBeInTheDocument();
  });

  it("lists the confirmed IOCs as decided by the cell, with their notes", async () => {
    await openIocs();

    fireEvent.click(tab(/Confirmed/));

    const o = nth(confirmed, 0);
    const row = (await screen.findByTitle(o.value)).closest("tr")!;
    expect(row).toHaveTextContent(lead.org.labels.intel_cell);
    expect(row).toHaveTextContent(o.ioc_note);
    expect(within(row).queryByRole("button", { name: "Confirm" })).not.toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "Clear" })).toBeInTheDocument();
  });

  it("shows a dash when nobody has decided", async () => {
    await openIocs({ "GET /intel/iocs": [{ ...nth(candidates, 0), ioc_by_role: null }] });

    expect(within(rowOf(nth(candidates, 0))).getByText("—")).toBeInTheDocument();
  });

  it("names the columns and the advisories in the organization's words", async () => {
    await openIocs();

    expect(screen.getByRole("columnheader", { name: lead.org.labels.workspace })).toBeInTheDocument();
    expect(screen.getByText(/the only observables released in/)).toHaveTextContent(
      `released in ${lead.org.labels.bulletins.toLowerCase()}`,
    );
  });

  it("falls back to 'Workspace' and 'advisories' when the organization has no words", async () => {
    const plain = makeMe({
      org_roles: ["intel"],
      org: { labels: { ...DEFAULT_LABELS, workspace: "", bulletins: "" } },
    });
    await openIocs({}, plain);

    expect(screen.getByRole("columnheader", { name: "Workspace" })).toBeInTheDocument();
    expect(screen.getByText(/released in advisories/)).toBeInTheDocument();
  });
});

describe("IOCs: filters", () => {
  it("shows one workspace's IOCs", async () => {
    await openIocs({ "GET /intel/iocs": [...candidates, elsewhere] });

    fireEvent.change(screen.getByRole("combobox", { name: "Workspace" }), { target: { value: other.id } });

    expect(values()).toEqual([elsewhere.value]);
  });

  it("offers each type in the list once, and shows one type's IOCs", async () => {
    await openIocs();
    const types = [...new Set(candidates.map((o) => o.type))].sort();

    const select = screen.getByRole("combobox", { name: "Type" });
    expect(
      within(select)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Any type", ...types.map(typeLabel)]);
    fireEvent.change(select, { target: { value: nth(types, 0) } });

    expect(values()).toEqual(candidates.filter((o) => o.type === nth(types, 0)).map((o) => o.value));
  });

  it.each([
    ["value", nth(candidates, 1).value.toUpperCase(), [nth(candidates, 1).value]],
    ["note", "phishing kit", [nth(candidates, 2).value]],
    ["nothing but spaces", "   ", candidates.map((o) => o.value)],
  ])("searches by %s", async (_by, search, shown) => {
    const noted = candidates.map((o, i) => (i === 2 ? { ...o, ioc_note: "Seen in the Phishing kit" } : o));
    await openIocs({ "GET /intel/iocs": noted });

    fireEvent.change(screen.getByRole("textbox", { name: "Value or note" }), { target: { value: search } });

    expect(values()).toEqual(shown);
  });
});

describe("IOCs: decisions", () => {
  const o = nth(candidates, 0);

  it("confirms a candidate and reloads the list and the counts", async () => {
    const api = await openIocs();

    fireEvent.click(within(rowOf(o)).getByRole("button", { name: "Confirm" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Confirm IOC" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("Confirmed as an IOC"));
    expect(api.called(`POST /observables/${o.id}/ioc`)[0]?.body).toEqual({ action: "yes" });
    await waitFor(() => expect(api.calls.filter((c) => c.path === "/intel/iocs")).toHaveLength(4));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("rejects a candidate with a note", async () => {
    const api = await openIocs();

    fireEvent.click(within(rowOf(o)).getByRole("button", { name: "Reject" }));
    fireEvent.change(within(screen.getByRole("dialog")).getByRole("textbox"), { target: { value: "A CDN address" } });
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Reject" }));

    await waitFor(() => expect(api.called(`POST /observables/${o.id}/ioc`)).toHaveLength(1));
    expect(api.called(`POST /observables/${o.id}/ioc`)[0]?.body).toEqual({ action: "no", note: "A CDN address" });
  });

  it("clears a confirmed IOC's decision", async () => {
    const api = await openIocs();
    fireEvent.click(tab(/Confirmed/));
    const c = nth(confirmed, 0);

    fireEvent.click(within((await screen.findByTitle(c.value)).closest("tr")!).getByRole("button", { name: "Clear" }));

    await waitFor(() => expect(api.called(`POST /observables/${c.id}/ioc`)).toHaveLength(1));
    expect(api.called(`POST /observables/${c.id}/ioc`)[0]?.body).toEqual({ action: "unassessed" });
  });

  it.each([
    [409, { detail: "The observable was merged into another" }, "The observable was merged into another"],
    [422, { detail: [{ msg: "The note is too long" }] }, "The note is too long"],
  ])("keeps the dialog open and shows the message on a %s", async (status, body, message) => {
    await openIocs({ "POST /observables/:id/ioc": reply(status, body) });

    fireEvent.click(within(rowOf(o)).getByRole("button", { name: "Confirm" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Confirm IOC" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent(message));
    expect(within(screen.getByRole("dialog")).getByRole("button", { name: "Confirm IOC" })).toBeEnabled();
  });

  it("opens where the observable is seen, and closes it", async () => {
    const api = await openIocs();

    fireEvent.click(within(rowOf(o)).getByRole("button", { name: "Where seen" }));

    const d = await screen.findByRole("dialog");
    expect(within(d).getByRole("heading", { name: "Observable" })).toBeInTheDocument();
    await waitFor(() => expect(api.called(`GET /observables/${o.id}`)).toHaveLength(1));
    fireEvent.click(within(d).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("opens where the observable is seen from the indicator itself", async () => {
    const api = await openIocs();

    fireEvent.click(screen.getByTitle(o.value));

    expect(await screen.findByRole("heading", { name: "Observable" })).toBeInTheDocument();
    await waitFor(() => expect(api.called(`GET /observables/${o.id}`)).toHaveLength(1));
  });
});

describe("IOCs: the type filter across tabs", () => {
  it("regression: a type the tab has none of stays chosen and shown, not applied unseen", async () => {
    await openIocs();
    const select = screen.getByRole<HTMLSelectElement>("combobox", { name: "Type" });
    fireEvent.change(select, { target: { value: "hash" } });

    fireEvent.click(screen.getByRole("tab", { name: /Confirmed/ }));
    await waitFor(() => expect(screen.queryByText("Loading…")).not.toBeInTheDocument());

    expect(select.selectedOptions[0]?.textContent).toBe(typeLabel("hash"));
    fireEvent.change(select, { target: { value: "" } });
    await waitFor(() => expect(screen.getAllByRole("row").length).toBe(confirmed.length + 1));
  });
});
