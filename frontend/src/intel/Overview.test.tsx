import { describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { DEFAULT_LABELS, failOnce, makeMe, mockApi, nth, renderPage, reply, type ApiCall } from "../test/render";
import { Overview } from "./Overview";
import { ActionRequests } from "./ActionRequests";
import { Queue } from "./Queue";
import overview from "../test/fixtures/api/intel-overview.json";
import queue from "../test/fixtures/api/intel-queue.json";
import endorsed from "../test/fixtures/api/intel-action-requests-endorsed.json";
import actionRequests from "../test/fixtures/api/management-action-requests.json";
import meIntelLead from "../test/fixtures/api/me-intel-lead.json";
import type { ActionRequest, IntelTTPRow, Me } from "@shared/types";

const me = meIntelLead as unknown as Me;
const tile = (label: string) => screen.getByText(label).closest("a")!;

describe("Intel Overview", () => {
  it("counts what the screens it opens show (defect 37)", async () => {
    // one of the two reports with the Intel cell is held: the Queue's Waiting filter (and the nav) leave it out
    const ov = { ...overview, waiting_for_review: 1, held: 1 };
    mockApi({ "GET /intel/overview": ov, "GET /intel/queue": queue, "GET /intel/action-requests": [] });
    renderPage(<Overview />, { me, path: "/" });
    await screen.findByText("TTP reports waiting for review");
    expect(tile("TTP reports waiting for review")).toHaveTextContent(/^1/);
    expect(tile("TTP reports waiting for review")).toHaveAttribute("href", "/queue");
    expect(tile("Held TTP reports")).toHaveAttribute("href", "/queue?filter=held");
    expect(tile("Open investigations")).toHaveTextContent(new RegExp(`^${overview.open_investigations}`));
    expect(tile(`Endorsed, awaiting ${me.org.labels.management}`)).toHaveAttribute("href", "/actions?tab=endorsed");
    expect(tile("Awaiting endorsement")).toHaveAttribute("href", "/actions");
  });

  it("shows a load error instead of an endless spinner (defect 53)", async () => {
    mockApi({
      "GET /intel/overview": reply(500, { detail: "Server error" }),
      "GET /intel/queue": queue,
      "GET /intel/action-requests": [],
    });
    renderPage(<Overview />, { me, path: "/" });
    expect(await screen.findByTestId("load-error")).toHaveTextContent("Server error");
  });
});

describe("Intel Action requests", () => {
  it("opens the tab named in the URL, so the Overview's endorsed tile lands on it (defect 37)", async () => {
    const api = mockApi({
      "GET /intel/action-requests": (c: ApiCall) => (c.query.get("status") === "endorsed" ? endorsed : []),
    });
    renderPage(<ActionRequests />, { me, path: "/actions", url: "/actions?tab=endorsed" });
    expect(await screen.findByRole("tab", { name: `With ${me.org.labels.management}` })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(api.calls.some((c) => c.query.get("status") === "endorsed")).toBe(true);
    expect(await screen.findByText(nth(endorsed, 0).action_type.label, { exact: false })).toBeInTheDocument();
  });
});

describe("Intel Queue", () => {
  it("shows a load error instead of 'Nothing here' when the queue fails (defect 53)", async () => {
    mockApi({ "GET /intel/queue": reply(500, { detail: "Server error" }), "GET /workspaces": [] });
    renderPage(<Queue />, { me, path: "/queue" });
    expect(await screen.findByTestId("load-error")).toHaveTextContent("Could not load the review queue");
    expect(screen.queryByText("Nothing here")).not.toBeInTheDocument();
  });
});

describe("Intel Overview: tiles and panels", () => {
  const requests = actionRequests as unknown as ActionRequest[];
  const raised = requests.filter((a) => a.status === "raised");
  const urgent = nth(
    raised.filter((a) => a.urgency === "urgent"),
    0,
  );
  const rows = queue as unknown as IntelTTPRow[];
  const waiting = rows.filter((t) => t.status === "submitted" || t.status === "intel_review");
  const open = (routes: Record<string, unknown> = {}, user: Me = me) => {
    const api = mockApi({
      "GET /intel/overview": overview,
      "GET /intel/queue": queue,
      "GET /intel/action-requests": raised,
      ...routes,
    });
    renderPage(<Overview />, { me: user, path: "/" });
    return api;
  };
  const panel = (title: string) => screen.getByRole("heading", { name: title }).closest("section")!;
  /** A count tile, by the label it ends with. */
  const findTile = (label: string) => screen.findByRole("link", { name: new RegExp(`${label}$`) });

  it("shows Loading while the counts load", async () => {
    open({ "GET /intel/overview": () => new Promise<never>(() => undefined) });

    expect(await screen.findByText("Loading…")).toBeInTheDocument();
  });

  it("loads the counts again on Try again", async () => {
    let fail = true;
    const api = open({ "GET /intel/overview": () => (fail ? reply(500, { detail: "Server error" }) : overview) });
    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent(`Could not load the ${me.org.labels.intel_cell} overview`);

    fail = false;
    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findByText("Open investigations")).toBeInTheDocument();
    expect(api.called("GET /intel/overview")).toHaveLength(2);
  });

  it("names the page and the stages in the organization's words", async () => {
    open();

    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(me.org.labels.intel_cell);
    expect(screen.getByText(/before it reaches/)).toHaveTextContent(`before it reaches ${me.org.labels.management}`);
    expect(tile(`With the ${me.org.labels.external_stage.toLowerCase()}`)).toHaveTextContent(/^0/);
    expect(tile(`${me.org.labels.bulletin} drafts`)).toHaveAttribute("href", "/bulletins");
  });

  it("says 'an external stage' when the organization has no word for it", async () => {
    open({}, makeMe({ org_roles: ["intel"], org: { labels: { ...DEFAULT_LABELS, external_stage: "" } } }));

    expect(await screen.findByText("With an external stage")).toBeInTheDocument();
  });

  it("counts statuses and requests the server does not list as none", async () => {
    open({ "GET /intel/overview": { ...overview, ttp_statuses: {}, action_requests: {} } });

    await screen.findByText("Accepted TTP reports");
    expect(tile("Accepted TTP reports")).toHaveTextContent(/^0/);
    expect(tile(`With ${me.org.labels.management}`)).toHaveTextContent(/^0/);
    expect(tile("Awaiting endorsement")).toHaveTextContent(/^0/);
  });

  it.each([
    ["Urgent action requests", "urgent_actions", "urgent"],
    ["IOC candidates to vet", "ioc_candidates", "attention"],
    ["Proposed actors to curate", "proposed_actors", "attention"],
  ])("marks '%s' only while there is something to count", async (label, count, tone) => {
    open({ "GET /intel/overview": { ...overview, [count]: 2 } });

    expect(await findTile(label)).toHaveClass(tone);
  });

  it.each([
    ["Urgent action requests", "urgent_actions", "urgent"],
    ["IOC candidates to vet", "ioc_candidates", "attention"],
  ])("does not mark '%s' at zero", async (label, count, tone) => {
    open({ "GET /intel/overview": { ...overview, [count]: 0 } });

    expect(await findTile(label)).not.toHaveClass(tone);
  });

  it("lists the urgent requests waiting for endorsement, and only those", async () => {
    open({ "GET /intel/action-requests": [...raised, { ...urgent, id: "ar_routine", urgency: "routine" }] });

    const list = within(await waitFor(() => panel("Urgent action requests")));
    const items = list.getAllByRole("listitem");
    expect(items).toHaveLength(raised.filter((a) => a.urgency === "urgent").length);
    expect(nth(items, 0)).toHaveTextContent(`${urgent.action_type!.label} on ${urgent.target_system!.label}`);
    expect(nth(items, 0)).toHaveTextContent(
      `${urgent.workspace_name} · #${urgent.investigation!.number} ${urgent.investigation!.title}`,
    );
    expect(nth(items, 0)).toHaveTextContent(`by ${urgent.raised_by_name}`);
    expect(within(nth(items, 0)).getByRole("link", { name: "Review" })).toHaveAttribute("href", "/actions");
  });

  it("names a request's target when it is not a known system", async () => {
    open({ "GET /intel/action-requests": [{ ...urgent, target_system: null, target: "203.0.113.44" }] });

    expect(await screen.findByText("203.0.113.44")).toBeInTheDocument();
  });

  it("says when no urgent request waits", async () => {
    open({ "GET /intel/action-requests": [] });

    expect(await screen.findByText("No urgent requests waiting")).toBeInTheDocument();
  });

  it("lists the reports waiting longest with the cell, marking held ones", async () => {
    const held = { ...nth(waiting, 0), held: true };
    open({ "GET /intel/queue": rows.map((t) => (t.id === held.id ? held : t)) });

    const list = within(await waitFor(() => panel("Oldest in the queue")));
    expect(list.getAllByRole("listitem")).toHaveLength(waiting.length);
    const first = list.getByRole("link", { name: new RegExp(held.title) });
    expect(first).toHaveAttribute("href", `/t/${held.id}`);
    expect(first.closest("li")).toHaveTextContent(`${held.workspace_name} · submitted`);
    expect(within(first.closest("li")!).getByText("held")).toBeInTheDocument();
  });

  it("lists at most six reports", async () => {
    const many = Array.from({ length: 7 }, (_, i) => ({ ...nth(waiting, 0), id: `ttp_${i}`, title: `Report ${i}` }));
    open({ "GET /intel/queue": many });

    expect(await screen.findByText("Report 5")).toBeInTheDocument();
    expect(screen.queryByText("Report 6")).not.toBeInTheDocument();
  });

  it("says when the queue is empty", async () => {
    open({ "GET /intel/queue": rows.filter((t) => !waiting.includes(t)) });

    expect(await screen.findByText("The queue is empty")).toBeInTheDocument();
  });

  it("shows a load error, not 'No urgent requests waiting', when the requests fail (regression KD-21)", async () => {
    open({ "GET /intel/action-requests": reply(500, { detail: "Server error" }) });

    await screen.findByText("Urgent action requests", { selector: "h3" });
    const error = await within(panel("Urgent action requests")).findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the action requests");
    expect(error).toHaveTextContent("Server error");
    expect(screen.queryByText("No urgent requests waiting")).not.toBeInTheDocument();
  });

  it("loads the urgent requests again on Try again (regression KD-21)", async () => {
    const api = open({ "GET /intel/action-requests": failOnce(raised) });
    await screen.findByText("Urgent action requests", { selector: "h3" });
    const error = await within(panel("Urgent action requests")).findByTestId("load-error");

    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await within(panel("Urgent action requests")).findAllByRole("listitem")).not.toHaveLength(0);
    expect(api.called("GET /intel/action-requests")).toHaveLength(2);
  });

  it("shows a load error, not 'The queue is empty', when the queue fails (regression KD-21)", async () => {
    open({ "GET /intel/queue": reply(500, { detail: "Server error" }) });

    await screen.findByText("Oldest in the queue");
    const error = await within(panel("Oldest in the queue")).findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the review queue");
    expect(screen.queryByText("The queue is empty")).not.toBeInTheDocument();
  });

  it("loads the queue again on Try again (regression KD-21)", async () => {
    const api = open({ "GET /intel/queue": failOnce(queue) });
    await screen.findByText("Oldest in the queue");
    const error = await within(panel("Oldest in the queue")).findByTestId("load-error");

    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await within(panel("Oldest in the queue")).findByText(nth(waiting, 0).title)).toBeInTheDocument();
    expect(api.called("GET /intel/queue")).toHaveLength(2);
  });
});
