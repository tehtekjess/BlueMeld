import { useState, type ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { Campaign, ChartData } from "@shared/types";
import { held } from "../../../../test/held";
import { failOnce, nth, reply } from "../../../../test/render";
import type { ChartCtx } from "../chartCtx";
import {
  boardNo,
  campaignOf,
  ctxFor,
  namedGroup,
  recordedChart,
  renderAsLee,
  threatActors,
  withCampaign,
  withClosedCampaign,
} from "../chartTestKit";
import { GroupPanel } from "./GroupPanel";

const data = recordedChart();
const c = campaignOf(data);
const g = namedGroup(data);
const patchPath = `PATCH /campaigns/${c.id}`;
/** The pause after typing before our theory saves (useTheoryDraft). */
const THEORY_PAUSE_MS = 800;
const sprayer = nth(threatActors, 2);

/** The campaign's panel for `d` (the recorded chart by default). */
function renderCampaign(
  d: ChartData = recordedChart(),
  o: Partial<ChartCtx> = {},
  routes: Record<string, unknown> = {},
) {
  const ctx = ctxFor(d, o);
  const vg = [...ctx.view.groups, ...ctx.view.trimmed.groups].find((x) => x.id === g.id)!;
  return { ...renderAsLee(<GroupPanel ctx={ctx} g={vg} />, { [patchPath]: {}, ...routes }), ctx };
}

const patched = (api: ReturnType<typeof renderCampaign>["api"]) => api.called(patchPath).map((call) => call.body);

/** Lets a test refresh the chart the panel below shows, as a live update does. */
const liveChart: { set?: (d: ChartData) => void } = {};

/** The campaign's panel over chart data that a test can refresh (`liveChart.set`). */
function LiveCampaign(): ReactElement {
  const [d, setD] = useState(recordedChart);
  liveChart.set = setD;
  const ctx = ctxFor(d);
  const vg = [...ctx.view.groups, ...ctx.view.trimmed.groups].find((x) => x.id === g.id)!;
  return <GroupPanel ctx={ctx} g={vg} />;
}

afterEach(() => {
  vi.useRealTimers();
});

describe("campaign panel", () => {
  it("says why the threat actors could not load, instead of offering no actor", async () => {
    renderCampaign(recordedChart(), {}, { "GET /threat-actors": reply(500, { detail: "Actors are offline" }) });

    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the threat actors");
    expect(error).toHaveTextContent("Actors are offline");
    expect(screen.queryByRole("combobox", { name: "Suspected actor" })).not.toBeInTheDocument();
  });

  it("loads the threat actors again on Try again", async () => {
    renderCampaign(recordedChart(), {}, { "GET /threat-actors": failOnce(threatActors) });

    fireEvent.click(within(await screen.findByTestId("load-error")).getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("combobox", { name: "Suspected actor" })).toHaveValue(c.threat_actor_id);
    expect(screen.queryByTestId("load-error")).not.toBeInTheDocument();
  });

  it("shows the campaign's name, suspected actor, confidence, activity and boards", async () => {
    renderCampaign();

    expect(screen.getByRole("heading", { name: new RegExp(c.name) })).toBeInTheDocument();
    expect(await screen.findByRole("option", { name: "INVOICE SPIDER" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Suspected actor" })).toHaveValue(c.threat_actor_id);
    expect(screen.getByRole("tab", { name: "Likely" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Linked by").nextElementSibling).toHaveTextContent(
      "203.0.113.44, cdn-update-service.net, CORP\\h.ali",
    );
    expect(screen.getAllByRole("button", { name: /^#\d/ })).toHaveLength(g.board_ids.length);
  });

  it("says when the Intel cell named the campaign or wrote its theory", () => {
    const d = recordedChart();
    const byIntel = { name: "Ian Intel", cell: "intel" as const };
    renderCampaign({
      ...d,
      campaigns: d.campaigns.map((x) => (x.id === c.id ? { ...x, created_by: byIntel, theory_by: byIntel } : x)),
    });

    expect(screen.getByText(/Named by Ian Intel \(.+\) · Theory by Ian Intel/)).toBeInTheDocument();
  });

  it("renames the campaign", async () => {
    const { api, ctx } = renderCampaign();

    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Campaign name" }), {
      target: { value: "Invoice lure, HR pivot" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Renamed")).toBeInTheDocument();
    expect(patched(api)).toEqual([{ name: "Invoice lure, HR pivot" }]);
    expect(ctx.refresh).toHaveBeenCalled();
  });

  it.each([
    ["another actor", sprayer.id, { threat_actor_id: sprayer.id }],
    ["no actor", "", { threat_actor_id: null }],
  ])("changes the suspected actor to %s", async (_case, value, body) => {
    const { api } = renderCampaign();
    await screen.findByRole("option", { name: sprayer.name });

    fireEvent.change(screen.getByRole("combobox", { name: "Suspected actor" }), { target: { value } });

    await waitFor(() => expect(patched(api)).toEqual([body]));
  });

  it("changes the confidence", async () => {
    const { api } = renderCampaign();

    fireEvent.click(screen.getByRole("tab", { name: "Confirmed" }));

    await waitFor(() => expect(patched(api)).toEqual([{ confidence: "confirmed" }]));
  });

  it("closes an open campaign, saying it leaves the working set", async () => {
    const { api } = renderCampaign();

    fireEvent.click(screen.getByRole("button", { name: "Close campaign" }));

    expect(await screen.findByText(/Closed. It leaves the working set/)).toBeInTheDocument();
    expect(patched(api)).toEqual([{ status: "closed" }]);
  });

  it("reopens a closed campaign", async () => {
    const { api } = renderCampaign(withClosedCampaign(recordedChart()));

    fireEvent.click(screen.getByRole("button", { name: "Reopen campaign" }));

    expect(await screen.findByText("Reopened")).toBeInTheDocument();
    expect(patched(api)).toEqual([{ status: "open" }]);
    expect(screen.getByText("closed")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^(Collapse|Expand)$/ })).not.toBeInTheDocument();
  });

  it("says why a change was refused, and leaves the chart as it was", async () => {
    const { ctx } = renderCampaign(
      recordedChart(),
      {},
      { [patchPath]: reply(403, { detail: "Only the team may edit" }) },
    );

    fireEvent.click(screen.getByRole("tab", { name: "Suspected" }));

    expect(await screen.findByText("Only the team may edit")).toBeInTheDocument();
    expect(ctx.refresh).not.toHaveBeenCalled();
  });

  it("focuses the chart on the campaign, collapses it and replays it", () => {
    const { ctx } = renderCampaign();

    fireEvent.click(screen.getByRole("button", { name: "Focus" }));
    fireEvent.click(screen.getByRole("button", { name: "Collapse" }));
    fireEvent.click(screen.getByRole("button", { name: "Replay" }));

    expect(ctx.focus).toHaveBeenCalledWith({ kind: "group", id: g.id });
    expect(ctx.setCollapsed).toHaveBeenCalledWith(g.id, true);
    expect(ctx.replay).toHaveBeenCalledWith(c.id);
  });

  it("expands a collapsed campaign", () => {
    const ctx = ctxFor(recordedChart(), { settings: { collapsed: new Set([g.id]) } });
    const vg = ctx.view.groups.find((x) => x.id === g.id)!;
    renderAsLee(<GroupPanel ctx={ctx} g={vg} />);

    fireEvent.click(screen.getByRole("button", { name: "Expand" }));

    expect(ctx.setCollapsed).toHaveBeenCalledWith(g.id, false);
  });

  it("names the other campaigns connected to the group, and the boards that joined after it closed", () => {
    const d = withClosedCampaign(recordedChart());
    d.groups = d.groups.map((x) =>
      x.id === g.id ? { ...x, also: ["cmp_elsewhere"], new_since_closed: [boardNo(d, 5).id] } : x,
    );

    renderCampaign(d);

    expect(screen.getByText(/Also connected to this group: another campaign\./)).toBeInTheDocument();
    expect(screen.getByText("New boards joined after it was closed: #5.")).toBeInTheDocument();
    expect(within(screen.getByRole("button", { name: /^#5/ })).getByText("new")).toBeInTheDocument();
  });

  it("opens a board from the campaign's list", () => {
    const { ctx } = renderCampaign();

    fireEvent.click(screen.getByRole("button", { name: /^#2/ }));

    expect(ctx.select).toHaveBeenCalledWith({ kind: "board", id: boardNo(data, 2).id });
  });

  it("shows the date of the campaign's first board", () => {
    renderCampaign();

    expect(screen.getByText("First board").nextElementSibling).not.toHaveTextContent("—");
  });
});

describe("campaign techniques", () => {
  /** The techniques listed, by ATT&CK id, in the order shown. */
  const shown = () => screen.getAllByTitle(/ · /).map((t) => /T\d{4}(\.\d{3})?/.exec(t.textContent)?.[0]);

  it("lists the techniques the boards reported in kill-chain order", () => {
    const d = recordedChart();
    d.boards = d.boards.map((b) => ({ ...b, ttps: b.ttps.map((t) => ({ ...t, tactic: t.tactic ?? "persistence" })) }));

    renderCampaign(d);

    expect(shown()).toEqual(["T1566.001", "T1059.001", "T1053.005", "T1021.002", "T1560.001", "T1071.001", "T1048"]);
  });

  it("shows a technique reported without a tactic", () => {
    renderCampaign();

    expect(screen.getByTitle("BLUE1-T7 · draft")).toHaveTextContent("No tactic");
  });

  it("says when the boards have no TTP reports yet", () => {
    const d = recordedChart();
    d.boards = d.boards.map((b) => ({ ...b, ttps: [] }));

    renderCampaign(d);

    expect(screen.getByText("No TTP reports yet.")).toBeInTheDocument();
  });

  it("opens the ATT&CK view filtered to the campaign", () => {
    const { ctx } = renderCampaign();

    fireEvent.click(screen.getByRole("button", { name: "Open in ATT&CK →" }));

    expect(ctx.openAttack).toHaveBeenCalledWith(c.id);
  });
});

describe("forgetting a campaign's name", () => {
  it("asks first, then forgets it and goes back to the overview", async () => {
    const { api, ctx } = renderCampaign(recordedChart(), {}, { "DELETE /campaigns/:id": {} });

    fireEvent.click(screen.getByRole("button", { name: "Forget this name…" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent(`Forget "${c.name}"?`);
    expect(dialog).toHaveTextContent("Fusion cell is not affected");
    fireEvent.click(within(dialog).getByRole("button", { name: "Forget it" }));

    await waitFor(() => expect(ctx.select).toHaveBeenCalledWith(null));
    expect(api.called(`DELETE /campaigns/${c.id}`)).toHaveLength(1);
    expect(ctx.refresh).toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("keeps the name when the person cancels", () => {
    const { api } = renderCampaign();

    fireEvent.click(screen.getByRole("button", { name: "Forget this name…" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(api.called(`DELETE /campaigns/${c.id}`)).toHaveLength(0);
  });

  it("keeps the dialog open with the reason when forgetting fails (regression KD-33)", async () => {
    const { ctx } = renderCampaign(
      recordedChart(),
      {},
      { "DELETE /campaigns/:id": reply(409, { detail: "The campaign has a replay" }) },
    );

    fireEvent.click(screen.getByRole("button", { name: "Forget this name…" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Forget it" }));

    expect(await within(screen.getByRole("dialog")).findByRole("alert")).toHaveTextContent("The campaign has a replay");
    expect(ctx.select).not.toHaveBeenCalled();
  });
});

describe("campaign panel in the past", () => {
  it("shows the actor and confidence as text", () => {
    renderCampaign(recordedChart(), { readOnly: true });

    expect(screen.getByText("INVOICE SPIDER?")).toBeInTheDocument();
    expect(screen.getByText(c.confidence)).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Suspected actor" })).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Our theory" })).not.toBeInTheDocument();
    expect(screen.queryByText(/^A draft from the boards is a starting point/)).not.toBeInTheDocument();
  });

  it.each(["Rename", "Close campaign", "Forget this name…", "Use as our theory", "Redraft", "Ask"])(
    "offers no %s",
    (name) => {
      renderCampaign(recordedChart(), { readOnly: true });

      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    },
  );

  it("says when no actor is suspected", () => {
    renderCampaign(withCampaign(recordedChart(), { threat_actor: null, threat_actor_id: null }), { readOnly: true });

    expect(screen.getByText("No suspected actor")).toBeInTheDocument();
  });
});

describe("campaign theory", () => {
  const draftOf = (o: Partial<Campaign["draft"]>): Campaign["draft"] => ({ ...c.draft, ...o });

  it("says why there are two theories, under the heading", () => {
    renderCampaign();

    expect(
      screen.getByText("A draft from the boards is a starting point; our theory is what the team stands behind."),
    ).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Drafted from the boards" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Our theory" })).toHaveAttribute("aria-selected", "false");
  });

  it("shows an outline from the boards when the organization allows no model", () => {
    renderCampaign();

    expect(screen.getByText(/3 boards are connected through/)).toBeInTheDocument();
    expect(
      screen.getByText(/^An outline from 3 boards \(this organization allows no AI model\) · /),
    ).toBeInTheDocument();
  });

  it("labels the assistant's draft as its own", () => {
    renderCampaign(withCampaign(recordedChart(), { draft: draftOf({ source: "model" }) }));

    expect(screen.getByText(/^Drafted by the assistant from 3 boards · /)).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Drafted from the boards" })).toBeInTheDocument();
  });

  it("names the boards that joined after the draft", () => {
    const b5 = boardNo(data, 5);
    renderCampaign(
      withCampaign(recordedChart(), { draft: draftOf({ board_ids: c.draft.board_ids.filter((id) => id !== b5.id) }) }),
    );

    expect(screen.getByText("#5 joined after this draft.")).toBeInTheDocument();
  });

  it("says the assistant is drafting", () => {
    renderCampaign(withCampaign(recordedChart(), { draft: draftOf({ pending: true }) }));

    expect(screen.getByText(/The assistant is drafting the theory from the boards/)).toBeInTheDocument();
  });

  it.each([
    ["Redraft", c.draft],
    ["Draft a theory from the boards", draftOf({ text: "", board_ids: [], at: null, source: null })],
  ])("asks for a new draft with %s, and reloads the chart", async (button, draft) => {
    const { api, ctx } = renderCampaign(
      withCampaign(recordedChart(), { draft }),
      {},
      { "POST /campaigns/:id/draft": {} },
    );

    fireEvent.click(screen.getByRole("button", { name: button }));

    await waitFor(() => expect(ctx.refresh).toHaveBeenCalled());
    expect(api.called(`POST /campaigns/${c.id}/draft`)).toHaveLength(1);
  });

  it("says why a draft could not be asked for", async () => {
    renderCampaign(recordedChart(), {}, { "POST /campaigns/:id/draft": reply(503, { detail: "The model is busy" }) });

    fireEvent.click(screen.getByRole("button", { name: "Redraft" }));

    expect(await screen.findByText("The model is busy")).toBeInTheDocument();
  });

  it("offers nothing to draft in the past when there is no draft", () => {
    renderCampaign(withCampaign(recordedChart(), { draft: draftOf({ text: "" }) }), { readOnly: true });

    expect(screen.queryByRole("button", { name: "Draft a theory from the boards" })).not.toBeInTheDocument();
  });

  it.each([
    ["Use as our theory", "button"],
    ["Our theory", "tab"],
  ] as const)("switches to our theory with %s", async (name, role) => {
    const { api } = renderCampaign();

    fireEvent.click(screen.getByRole(role, { name }));

    await waitFor(() => expect(patched(api)).toEqual([{ theory_mode: "own" }]));
  });

  it("saves our theory once typing pauses", async () => {
    const { api } = renderCampaign(withCampaign(recordedChart(), { theory_mode: "own", theory_text: "Started with" }));
    const box = screen.getByRole("textbox", { name: "What we think is happening" });
    expect(box).toHaveValue("Started with");

    fireEvent.change(box, { target: { value: "Started with a lure" } });
    fireEvent.change(box, { target: { value: "Started with a lure, then RDP" } });

    expect(screen.getByText("Our theory · saving…")).toBeInTheDocument();
    expect(patched(api)).toEqual([]);
    expect(await screen.findByText("Our theory · saved", undefined, { timeout: 2000 })).toBeInTheDocument();
    expect(patched(api)).toEqual([{ theory_text: "Started with a lure, then RDP" }]);
  });

  it("saves our theory one save at a time, the latest text last (regression: an older save could land last)", async () => {
    vi.useFakeTimers();
    const patch = held();
    const { api } = renderCampaign(
      withCampaign(recordedChart(), { theory_mode: "own", theory_text: "" }),
      {},
      { [patchPath]: patch.handler },
    );
    const box = screen.getByRole("textbox", { name: "What we think is happening" });

    fireEvent.change(box, { target: { value: "A lure" } });
    await act(() => vi.advanceTimersByTimeAsync(THEORY_PAUSE_MS));
    fireEvent.change(box, { target: { value: "A lure, then RDP" } });
    await act(() => vi.advanceTimersByTimeAsync(THEORY_PAUSE_MS));
    fireEvent.change(box, { target: { value: "A lure, then RDP to FS-01" } });
    await act(() => vi.advanceTimersByTimeAsync(THEORY_PAUSE_MS));

    expect(patched(api)).toEqual([{ theory_text: "A lure" }]);
    patch.release(0);
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(patched(api)).toEqual([{ theory_text: "A lure" }, { theory_text: "A lure, then RDP to FS-01" }]);
    expect(screen.getByText("Our theory · saving…")).toBeInTheDocument();
    patch.release(1);
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(screen.getByText("Our theory · saved")).toBeInTheDocument();
  });

  it("sends theory-mode changes one at a time, the last choice last (regression: they could land out of order)", async () => {
    const patch = held();
    const { api } = renderCampaign(recordedChart(), {}, { [patchPath]: patch.handler });

    fireEvent.click(screen.getByRole("tab", { name: "Our theory" }));
    fireEvent.click(screen.getByRole("tab", { name: "Drafted from the boards" }));

    expect(patched(api)).toEqual([{ theory_mode: "own" }]);
    expect(screen.getByRole("tab", { name: "Drafted from the boards" })).toHaveAttribute("aria-selected", "true");
    patch.release(0);
    await waitFor(() => expect(patched(api)).toEqual([{ theory_mode: "own" }, { theory_mode: "ai" }]));
    patch.release(1);
  });

  it("says why our theory was not saved", async () => {
    renderCampaign(
      withCampaign(recordedChart(), { theory_mode: "own" }),
      {},
      {
        [patchPath]: reply(409, { detail: "Someone else is editing the theory" }),
      },
    );

    fireEvent.change(screen.getByRole("textbox", { name: "What we think is happening" }), {
      target: { value: "A guess" },
    });

    expect(
      await screen.findByText("Someone else is editing the theory", undefined, { timeout: 2000 }),
    ).toBeInTheDocument();
  });

  it("shows our theory read-only in the past", () => {
    renderCampaign(withCampaign(recordedChart(), { theory_mode: "own", theory_text: "A guess" }), { readOnly: true });

    expect(screen.getByRole("textbox", { name: "What we think is happening" })).toHaveAttribute("readonly");
  });

  it("shows the copied draft after Use as our theory (regression KD-34)", async () => {
    const own = withCampaign(recordedChart(), { theory_mode: "own", theory_text: c.draft.text });
    /** The panel as the page shows it: a refresh loads the chart the server now has. */
    function Live(): ReactElement {
      const [d, setD] = useState(recordedChart());
      const ctx = ctxFor(d, {
        refresh: () => {
          setD(own);
          return Promise.resolve();
        },
      });
      return <GroupPanel ctx={ctx} g={ctx.view.groups.find((x) => x.id === g.id)!} />;
    }
    renderAsLee(<Live />, { [patchPath]: {} });

    fireEvent.click(screen.getByRole("button", { name: "Use as our theory" }));

    const box = await screen.findByRole("textbox", { name: "What we think is happening" });
    expect(box).toHaveValue(c.draft.text);
  });
});

describe("campaign panel: a second click before the chart reloads", () => {
  const noDraft: Campaign["draft"] = { ...c.draft, text: "", board_ids: [], at: null, source: null };
  const draftPath = `POST /campaigns/${c.id}/draft`;

  it.each([
    ["Close campaign", recordedChart(), patchPath],
    ["Reopen campaign", withClosedCampaign(recordedChart()), patchPath],
    ["Use as our theory", recordedChart(), patchPath],
    ["Redraft", recordedChart(), draftPath],
    ["Draft a theory from the boards", withCampaign(recordedChart(), { draft: noDraft }), draftPath],
  ])("sends %s once (regression: each click sent it again)", async (name, d, route) => {
    const refresh = vi.fn(() => new Promise<void>(() => undefined));
    const { api } = renderCampaign(d, { refresh }, { "POST /campaigns/:id/draft": {} });
    const button = screen.getByRole("button", { name });

    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    fireEvent.click(button);

    expect(api.called(route)).toHaveLength(1);
    expect(button).toBeDisabled();
  });
});

describe("campaign panel: saves that fail or overlap", () => {
  it("starts a rename from the name shown, after a teammate renamed it (regression W2-FA-7: Save put the old name back)", async () => {
    const { api } = renderAsLee(<LiveCampaign />, { [patchPath]: {} });
    act(() => liveChart.set?.(withCampaign(recordedChart(), { name: "VPN spray to svc-backup" }))); // a live refresh

    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    expect(screen.getByRole("textbox", { name: "Campaign name" })).toHaveValue("VPN spray to svc-backup");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(patched(api)).toEqual([{ name: "VPN spray to svc-backup" }]));
  });

  it("says our theory is not saved once its save fails, not 'saving…' for ever (regression W2-FA-13)", async () => {
    renderCampaign(
      withCampaign(recordedChart(), { theory_mode: "own", theory_text: "" }),
      {},
      {
        [patchPath]: reply(409, { detail: "The campaign was forgotten" }),
      },
    );

    fireEvent.change(screen.getByRole("textbox", { name: "What we think is happening" }), {
      target: { value: "A lure, then RDP" },
    });

    expect(await screen.findByText("Our theory · not saved", undefined, { timeout: 2000 })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "What we think is happening" })).toHaveValue("A lure, then RDP");
  });

  it("keeps the rename open with the typed name when the save fails (regression: the typed name was lost)", async () => {
    const { ctx } = renderCampaign(recordedChart(), {}, { [patchPath]: reply(422, { detail: "Name the campaign" }) });

    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Campaign name" }), { target: { value: "Invoice lure" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Name the campaign")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Campaign name" })).toHaveValue("Invoice lure");
    expect(screen.getByText("Not saved")).toBeInTheDocument();
    expect(ctx.refresh).not.toHaveBeenCalled();
  });

  it("sends confidence changes one at a time, the last choice last (regression: they could land out of order)", async () => {
    const patch = held();
    const { api } = renderCampaign(recordedChart(), {}, { [patchPath]: patch.handler });

    fireEvent.click(screen.getByRole("tab", { name: "Suspected" }));
    fireEvent.click(screen.getByRole("tab", { name: "Confirmed" }));

    expect(patched(api)).toEqual([{ confidence: "suspected" }]);
    expect(screen.getByRole("tab", { name: "Confirmed" })).toHaveAttribute("aria-selected", "true");
    patch.release(0);
    await waitFor(() => expect(patched(api)).toEqual([{ confidence: "suspected" }, { confidence: "confirmed" }]));
    patch.release(1);
  });

  it("sends suspected-actor changes one at a time, the last choice last (regression: they could land out of order)", async () => {
    const patch = held();
    const { api } = renderCampaign(recordedChart(), {}, { [patchPath]: patch.handler });
    await screen.findByRole("option", { name: sprayer.name });
    const select = screen.getByRole("combobox", { name: "Suspected actor" });

    fireEvent.change(select, { target: { value: "" } });
    fireEvent.change(select, { target: { value: sprayer.id } });

    expect(patched(api)).toEqual([{ threat_actor_id: null }]);
    expect(select).toHaveValue(sprayer.id);
    patch.release(0);
    await waitFor(() => expect(patched(api)).toEqual([{ threat_actor_id: null }, { threat_actor_id: sprayer.id }]));
    patch.release(1);
  });
});
