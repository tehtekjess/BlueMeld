import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { makeMe, mockApi, nth, renderPage, reply, type ApiCall } from "../test/render";
import { evidenceUrl } from "@shared/board/evidence";
import { findToast, never } from "./intelTestKit";
import { ActionRequests } from "./ActionRequests";
import endorsedSample from "../test/fixtures/api/intel-action-requests-endorsed.json";
import requestSample from "../test/fixtures/api/intel-action-requests-all.json";
import meIntelLead from "../test/fixtures/api/me-intel-lead.json";
import type { ActionRequest, Evidence, Me } from "@shared/types";

const lead = meIntelLead as unknown as Me;
const analyst = makeMe({ org: lead.org, org_roles: ["intel"], roles: ["intel"], apps: ["intel"], workspaces: [] });
const all = requestSample as unknown as ActionRequest[];
const endorsed = endorsedSample as unknown as ActionRequest[];
/** The recorded request waiting for the Intel cell: urgent, on a team system, with text evidence. */
const raised = all.find((a) => a.status === "raised")!;
const executed = all.find((a) => a.status === "executed")!;
const system = raised.target_system!;
const evidence = raised.evidence![0]!;

/** GET /intel/action-requests?status=: the recorded requests in that status ("all" for every one). */
function byStatus(lists: Record<string, ActionRequest[]>) {
  return (call: ApiCall) => lists[call.query.get("status") ?? ""] ?? [];
}

const LISTS = { raised: [raised], endorsed, all };

function renderLane(routes: Record<string, unknown> = {}, opts: { url?: string; me?: Me } = {}) {
  const api = mockApi({ "GET /intel/action-requests": byStatus(LISTS), ...routes });
  renderPage(<ActionRequests />, { me: opts.me ?? lead, path: "/actions", url: opts.url ?? "/actions" });
  return api;
}

/** The statuses asked for, in order. */
function asked(api: ReturnType<typeof mockApi>): (string | null)[] {
  return api.called("GET /intel/action-requests").map((c) => c.query.get("status"));
}

async function cardFor(ar: ActionRequest): Promise<HTMLElement> {
  const scope = await screen.findByText(ar.justification, { selector: "dd" });
  return scope.closest("article")!;
}

describe("Action requests: states", () => {
  it("shows a spinner while the requests load", () => {
    renderLane({ "GET /intel/action-requests": never });

    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("shows a load error with Try again, and the requests once the retry succeeds", async () => {
    let failing = true;
    renderLane({
      "GET /intel/action-requests": (c: ApiCall) =>
        failing ? reply(500, { detail: "Database unavailable" }) : byStatus(LISTS)(c),
    });

    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the action requests");
    failing = false;
    await userEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await cardFor(raised)).toBeInTheDocument();
  });

  it("says nothing is waiting for endorsement", async () => {
    renderLane({ "GET /intel/action-requests": [] });

    expect(await screen.findByText("Nothing waiting for endorsement")).toBeInTheDocument();
  });

  it("says no requests are on another tab", async () => {
    renderLane({ "GET /intel/action-requests": [] }, { url: "/actions?tab=endorsed" });

    expect(await screen.findByText("No requests here")).toBeInTheDocument();
  });
});

describe("Action requests: tabs", () => {
  it("opens on the requests awaiting endorsement, with their count", async () => {
    const api = renderLane();

    expect(await screen.findByRole("tab", { name: /Awaiting endorsement\s*1/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(asked(api)).toContain("raised");
    expect(screen.getByRole("tab", { name: "With Management" })).toBeInTheDocument();
  });

  it("opens the tab the URL names", async () => {
    const api = renderLane({}, { url: "/actions?tab=endorsed" });

    expect(await cardFor(nth(endorsed, 0))).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "With Management" })).toHaveAttribute("aria-selected", "true");
    expect(asked(api)).toEqual(expect.arrayContaining(["endorsed", "raised"]));
  });

  it("asks for every request on All", async () => {
    const api = renderLane();
    await cardFor(raised);

    await userEvent.click(screen.getByRole("tab", { name: "All" }));

    expect(await cardFor(executed)).toBeInTheDocument();
    expect(asked(api)).toContain("all");
  });

  it("falls back to the awaiting tab for an unknown tab in the URL", async () => {
    renderLane({}, { url: "/actions?tab=bogus" });

    expect(await screen.findByRole("tab", { name: /Awaiting endorsement/ })).toHaveAttribute("aria-selected", "true");
  });
});

describe("Action requests: the card", () => {
  it("shows a raised urgent request in full, with the decisions", async () => {
    renderLane();

    const card = await cardFor(raised);

    expect(within(card).getByText(/URGENT · raised/)).toBeInTheDocument();
    expect(within(card).getByRole("heading")).toHaveTextContent(`${raised.action_type!.label} on ${system.label}`);
    expect(card).toHaveTextContent(`${raised.action_type!.platform} · routed to ${raised.executor_group}`);
    expect(
      within(card).getByRole("link", { name: `#${raised.investigation!.number} ${raised.investigation!.title}` }),
    ).toHaveAttribute("href", `/b/${raised.investigation!.id}`);
    expect(within(card).getByText(`${system.band} space`)).toBeInTheDocument();
    expect(within(card).getByText(system.role)).toBeInTheDocument();
    expect(within(card).getByText(system.identifiers.join(" · "))).toBeInTheDocument();
    expect(within(card).getByText(raised.scope)).toBeInTheDocument();
    expect(within(card).getByText(`Evidence (${raised.evidence!.length})`)).toBeInTheDocument();
    expect(within(card).getByText(evidence.caption)).toBeInTheDocument();
    expect(
      within(card)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Approve now", "Endorse", "Return for evidence", "Decline"]); // the lead may approve it at once
  });

  it.each([
    { who: "an analyst who is not the lead", me: analyst },
    {
      who: "the lead, where the organization keeps urgent approvals for Management",
      me: { ...lead, org: { ...lead.org, intel_lead_approves_urgent: false } },
    },
  ])("offers no Approve now to $who", async ({ me }) => {
    renderLane({}, { me });

    const card = await cardFor(raised);

    expect(within(card).queryByRole("button", { name: "Approve now" })).toBeNull();
    expect(within(card).getByRole("button", { name: "Endorse" })).toBeInTheDocument();
  });

  it("approves an urgent request now on the commander's word, saying whose and how", async () => {
    const user = userEvent.setup({ delay: null });
    const api = renderLane({ "POST /action-requests/:id/approve": { ...raised, status: "approved" } });
    await user.click(within(await cardFor(raised)).getByRole("button", { name: "Approve now" }));
    const dialog = await screen.findByRole("dialog", { name: "Approve the urgent request now" });
    const approve = within(dialog).getByRole("button", { name: "Approve now" });
    expect(approve).toBeDisabled(); // whose instruction, and how, first

    await user.type(within(dialog).getByLabelText("Whose instruction"), "Dana Reyes");
    await user.selectOptions(within(dialog).getByLabelText("How it was given"), "call");
    await user.click(approve);

    await findToast(`Approved; routed to ${raised.executor_group}`);
    const body = api.called(`POST /action-requests/${raised.id}/approve`)[0]!.body as {
      authority: Record<string, string>;
    };
    // no time typed: the server's now, so a browser clock running ahead is never "in the future"
    expect(body.authority).toEqual({ kind: "delegated", by: "Dana Reyes", via: "call", ref: "" });
  });

  it("decides nothing on a request the reader raised", async () => {
    renderLane({}, { me: { ...lead, user: { ...lead.user, id: raised.raised_by! } } });

    const card = await cardFor(raised);

    expect(within(card).queryByRole("button", { name: "Endorse" })).toBeNull();
    expect(within(card).queryByRole("button", { name: "Approve now" })).toBeNull();
    expect(card).toHaveTextContent("You raised this request: someone else decides on it.");
  });

  it("warns in the Approve now dialog when the request moved on meanwhile", async () => {
    const user = userEvent.setup({ delay: null });
    let endorsedMeanwhile = false;
    const moved = { ...raised, status: "endorsed" };
    mockApi({
      "GET /intel/action-requests": (c: ApiCall) =>
        endorsedMeanwhile && c.query.get("status") === "raised" ? [moved] : byStatus(LISTS)(c),
    });
    const { client } = renderPage(<ActionRequests />, { me: lead, path: "/actions", url: "/actions" });
    await user.click(within(await cardFor(raised)).getByRole("button", { name: "Approve now" }));
    const dialog = await screen.findByRole("dialog", { name: "Approve the urgent request now" });

    endorsedMeanwhile = true; // another analyst endorses it; a live message refreshes the lists
    await client.invalidateQueries();

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "This request is no longer waiting for endorsement: it is now endorsed.",
    );
  });

  it("shows an endorsed request's Intel note and report, without decisions or the urgent bar", async () => {
    const ar = nth(endorsed, 0);
    renderLane({}, { url: "/actions?tab=endorsed" });

    const card = await cardFor(ar);

    expect(within(card).getByText(ar.intel_note!, { selector: "dd" })).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: "the TTP report behind it" })).toHaveAttribute(
      "href",
      `/t/${ar.ttp_report_id!}`,
    );
    expect(within(card).getByRole("heading")).toHaveTextContent(`on ${ar.target}`);
    expect(within(card).queryByRole("button")).not.toBeInTheDocument();
    expect(within(card).queryByText(/URGENT/)).not.toBeInTheDocument();
  });

  it("drops the urgent bar once an urgent request is executed", async () => {
    renderLane({}, { url: "/actions?tab=all" });

    const card = await cardFor(executed);

    expect(executed.urgency).toBe("urgent");
    expect(within(card).queryByText(/URGENT/)).not.toBeInTheDocument();
    expect(within(card).getByText("executed", { selector: ".badge" })).toHaveClass("badge-ok");
  });

  it("says when no justification was given, names a bare action, and shows a different requested target", async () => {
    const bare: ActionRequest = { ...raised, justification: "", action_type: null, target: "wks-hr-02.corp.local" };
    renderLane({ "GET /intel/action-requests": [bare] });

    const card = (await screen.findByText("(none given)")).closest("article")!;

    expect(within(card).getByRole("heading")).toHaveTextContent(`Action on ${system.label}`);
    expect(within(card).getByText("wks-hr-02.corp.local")).toBeInTheDocument();
  });

  /** The block of the recorded evidence changed by `patch`, found by the text it is shown under. */
  async function evidenceBlock(patch: Partial<Evidence>, shownAs = evidence.caption): Promise<HTMLElement> {
    renderLane({ "GET /intel/action-requests": [{ ...raised, evidence: [{ ...evidence, ...patch }] }] });
    return (await screen.findByText(shownAs)).parentElement!;
  }

  it("shows image evidence as the image, linked full size", async () => {
    const block = await evidenceBlock({ kind: "image" });

    expect(within(block).getByRole("img")).toHaveAttribute("src", evidenceUrl(evidence.id));
    expect(within(block).getByRole("link")).toHaveAttribute("href", evidenceUrl(evidence.id));
  });

  it("says tombstoned for removed evidence", async () => {
    const block = await evidenceBlock({ kind: "image", tombstoned: true, text: undefined });

    expect(within(block).getByText("tombstoned")).toBeInTheDocument();
    expect(within(block).queryByRole("img")).not.toBeInTheDocument();
  });

  it("shows only the caption of a file with nothing to preview", async () => {
    const block = await evidenceBlock(
      { kind: "file", text: undefined, caption: "", filename: "dump.pcap" },
      "dump.pcap",
    );

    expect(within(block).getByText("dump.pcap")).toBeInTheDocument();
    expect(block.children).toHaveLength(1);
  });

  it("shows the first 1,500 characters of pasted evidence, no more", async () => {
    const long = `${"a".repeat(1499)}bc`;
    renderLane({ "GET /intel/action-requests": [{ ...raised, evidence: [{ ...evidence, text: long }] }] });

    const pre = (await screen.findByText(evidence.caption)).parentElement!.querySelector("pre")!;

    expect(pre.textContent).toHaveLength(1500);
    expect(pre.textContent.endsWith("ab")).toBe(true);
  });
});

describe("Action requests: decisions", () => {
  const decide = (kind: string) => `POST /action-requests/${raised.id}/${kind}`;

  async function open(button: string): Promise<HTMLElement> {
    await userEvent.click(within(await cardFor(raised)).getByRole("button", { name: button }));
    return screen.getByRole("dialog");
  }

  it("endorses with an optional note, says Management has it, and reloads the lane", async () => {
    const api = renderLane({ "POST /action-requests/:id/:kind": {} });
    const dialog = await open("Endorse");

    expect(within(dialog).getByRole("heading", { name: "Endorse the request" })).toBeInTheDocument();
    expect(dialog).toHaveTextContent(
      `${raised.action_type!.label} on ${system.label} (${system.role}, ${system.band} space)urgent`,
    );
    expect(within(dialog).getByText(/the request goes to Management with your note/)).toBeInTheDocument();
    expect(within(dialog).getByText("Note (optional)")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Endorse" }));

    expect(await findToast("Endorsed; Management has it")).toBeInTheDocument();
    expect(api.called(decide("endorse"))[0]?.body).toEqual({ note: "" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() => expect(asked(api)).toEqual(["raised", "raised"]));
  });

  it("returns for evidence only with a note saying what is missing", async () => {
    const api = renderLane({ "POST /action-requests/:id/:kind": {} });
    const dialog = await open("Return for evidence");
    const submit = within(dialog).getByRole("button", { name: "Return" });

    expect(within(dialog).getByText("What evidence is missing? (required)")).toBeInTheDocument();
    expect(submit).toBeDisabled();
    await userEvent.type(within(dialog).getByRole("textbox"), "   ");
    expect(submit).toBeDisabled();
    await userEvent.type(within(dialog).getByRole("textbox"), "The EDR process tree");
    await userEvent.click(submit);

    expect(await findToast("Returned to the team")).toBeInTheDocument();
    expect(api.called(decide("return"))[0]?.body).toEqual({ note: "   The EDR process tree" });
  });

  it("lets an analyst decline with a note", async () => {
    const api = renderLane({ "POST /action-requests/:id/:kind": {} }, { me: analyst });
    const dialog = await open("Decline");

    expect(within(dialog).getByRole("heading", { name: "Decline the request" })).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("textbox"));
    await userEvent.paste("Contained by the team already");
    await userEvent.click(within(dialog).getByRole("button", { name: "Decline" }));

    expect(await findToast("Declined")).toBeInTheDocument();
    expect(api.called(decide("decline"))[0]?.body).toEqual({ note: "Contained by the team already" });
  });

  it.each([
    ["Endorse", "Endorse", 409, "Request is endorsed"],
    ["Return for evidence", "Return", 422, "Say what evidence is missing"],
    ["Decline", "Decline", 409, "The board is closed"],
  ])("keeps the %s dialog open and shows the refusal (%i)", async (button, submit, status, detail) => {
    renderLane({ "POST /action-requests/:id/:kind": reply(status, { detail }) });
    const dialog = await open(button);

    await userEvent.type(within(dialog).getByRole("textbox"), "Note");
    await userEvent.click(within(dialog).getByRole("button", { name: submit }));

    expect(await findToast(detail)).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("closes the dialog on Cancel without deciding", async () => {
    const api = renderLane();
    const dialog = await open("Endorse");

    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(api.calls.filter((c) => c.method === "POST")).toEqual([]);
  });

  it("names the requested target when the request has no system", async () => {
    renderLane({ "GET /intel/action-requests": [{ ...raised, target_system: null, urgency: "routine" }] });

    await userEvent.click(await screen.findByRole("button", { name: "Endorse" }));
    const dialog = screen.getByRole("dialog");

    expect(within(dialog).getByText(raised.target, { selector: ".mono" })).toBeInTheDocument();
    expect(within(dialog).queryByText("urgent")).not.toBeInTheDocument();
  });
});
