import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ChartData } from "@shared/types";
import { failOnce, latestToast, reply } from "../../../test/render";
import type { ChartCtx } from "./chartCtx";
import { ChartPanel } from "./ChartPanel";
import type { ChartSelection } from "./chartTypes";
import {
  boardNo,
  campaignOf,
  ctxFor,
  namedGroup,
  obsByValue,
  recordedChart,
  renderAsLee,
  suggestionFor,
  unnamedGroup,
  withClosedCampaign,
  wsId,
} from "./chartTestKit";

const data = recordedChart();
const b1 = boardNo(data, 1);
const b4 = boardNo(data, 4);
const b5 = boardNo(data, 5);

function renderPanel(sel: ChartSelection | null, ctx: ChartCtx = ctxFor(recordedChart()), routes = {}) {
  return { ...renderAsLee(<ChartPanel ctx={ctx} sel={sel} />, routes), ctx };
}

/** The recorded chart with a sixth board, open or closed, that links to nothing. */
function withLooseBoard(status: string): ChartData {
  const d = recordedChart();
  return { ...d, boards: [...d.boards, { ...boardNo(d, 5), id: "inv_loose", number: 6, title: "Odd login", status }] };
}

/** The recorded chart with a fourth, long-quiet board in the campaign and a third, busy one in the unnamed group. */
function withActivity(): ChartData {
  const d = recordedChart();
  const campaign = namedGroup(d);
  const unnamed = unnamedGroup(d);
  const quiet = { ...boardNo(d, 5), id: "inv_quiet", number: 7, last_activity_at: "2026-01-01T00:00:00Z" };
  const busy = { ...boardNo(d, 5), id: "inv_busy", number: 8, last_activity_at: "2099-01-01T00:00:00Z" };
  const more = (id: string, board: string) => (g: ChartData["groups"][number]) =>
    g.id === id ? { ...g, board_ids: [...g.board_ids, board] } : g;
  return {
    ...d,
    boards: [...d.boards, quiet, busy],
    groups: d.groups.map(more(campaign.id, quiet.id)).map(more(unnamed.id, busy.id)),
  };
}

/** The names on the candidate campaigns' cards, in order. */
const groupCards = (): string[] =>
  screen
    .getAllByRole("button", { name: /^(Invoice lure|Unnamed group)/ })
    .map((card) => card.querySelector("b")?.textContent ?? "");

describe("chart overview", () => {
  it("lists the candidate campaigns, with the unnamed pairs of boards on request", () => {
    const c = campaignOf(data);
    renderPanel(null);

    const campaign = screen.getByRole("button", { name: new RegExp(`^${c.name}`) });
    expect(campaign).toHaveTextContent(/INVOICE SPIDER\? · 3 boards · active .+ · 1 open question/);
    expect(screen.queryByRole("button", { name: /^Unnamed group/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Show 1 unnamed pair of boards" }));
    expect(screen.getByRole("button", { name: /^Unnamed group/ })).toHaveTextContent("name it to write a theory");
    fireEvent.click(screen.getByRole("button", { name: "Hide the pairs" }));
    expect(screen.queryByRole("button", { name: /^Unnamed group/ })).not.toBeInTheDocument();
  });

  it("opens a group from its card", () => {
    const { ctx } = renderPanel(null);
    fireEvent.click(screen.getByRole("button", { name: "Show 1 unnamed pair of boards" }));

    fireEvent.click(screen.getByRole("button", { name: /^Unnamed group/ }));

    expect(ctx.select).toHaveBeenCalledWith({ kind: "group", id: unnamedGroup(data).id });
  });

  it("lists the most recently active group first, or the one with the most boards", () => {
    renderPanel(null, ctxFor(withActivity()));
    expect(groupCards()).toEqual(["Unnamed group", campaignOf(data).name]);

    fireEvent.click(screen.getByRole("tab", { name: "Most boards" }));

    expect(groupCards()).toEqual([campaignOf(data).name, "Unnamed group"]);
  });

  it("lists five boards that link to nothing, and the rest on request", () => {
    const d = recordedChart();
    const loose = Array.from({ length: 7 }, (_, i) => ({ ...boardNo(d, 5), id: `inv_loose_${i}`, number: 6 + i }));
    renderPanel(null, ctxFor({ ...d, boards: [...d.boards, ...loose] }));
    expect(screen.getAllByRole("button", { name: "Look at it" })).toHaveLength(5);

    fireEvent.click(screen.getByRole("button", { name: "Show 2 more boards that link to nothing" }));

    expect(screen.getAllByRole("button", { name: "Look at it" })).toHaveLength(7);
  });

  it("notes what the working set leaves out, and shows everything on request", () => {
    const closed = withClosedCampaign(withLooseBoard("closed"));
    const ctx = ctxFor(closed, { settings: { scope: "working" } });
    renderPanel(null, ctx);

    expect(
      screen.getByText(/Left out of the working set: 1 closed campaign and 1 closed board that link to nothing \(#6\)/),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: new RegExp(`^${campaignOf(closed).name}`) })).toHaveTextContent("closed");
    fireEvent.click(screen.getByRole("button", { name: "Show everything" }));
    expect(ctx.showEverything).toHaveBeenCalled();
  });

  it("lists closed boards alone when no campaign is left out", () => {
    renderPanel(null, ctxFor(withLooseBoard("closed"), { settings: { scope: "working" } }));

    expect(
      screen.getByText(/Left out of the working set: 1 closed board that link to nothing \(#6\)\./),
    ).toBeInTheDocument();
  });

  it("asks someone to look at an open board that links to nothing", () => {
    const ctx = ctxFor(withLooseBoard("open"));
    renderPanel(null, ctx);

    expect(screen.getByText("#6 isn't linked to anything.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Look at it" }));
    expect(ctx.select).toHaveBeenCalledWith({ kind: "board", id: "inv_loose" });
  });

  it("sends a decision on an IOC candidate to each board that saw it", () => {
    const d: ChartData = {
      ...recordedChart(),
      ioc_candidates: [{ id: "obs_cand", type: "ip", value: "198.51.100.99", board_ids: [b1.id, b4.id] }],
    };
    const ctx = ctxFor(d);
    renderPanel(null, ctx);

    expect(screen.getByText("198.51.100.99")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Decide on #4" }));
    expect(ctx.openBoard).toHaveBeenCalledWith(b4.id);
  });

  it("lists the suggested links as needing attention", () => {
    renderPanel(null);

    expect(screen.getAllByRole("button", { name: "Tag it and link" })).toHaveLength(data.suggestions.length);
    expect(screen.queryByText("Nothing needs attention.")).not.toBeInTheDocument();
  });

  it("counts the open questions in the organization's words, and opens them", () => {
    const { ctx } = renderPanel(null);

    const card = screen.getByRole("button", { name: /open questions/ });
    expect(card).toHaveTextContent("3 open questions");
    expect(card).toHaveTextContent("for blue team and the Fusion cell");
    fireEvent.click(card);
    expect(ctx.showQuestions).toHaveBeenCalledWith("");
  });

  it("says why the questions could not load, not that none are open", () => {
    renderPanel(null, ctxFor(recordedChart(), { questions: [], questionsError: new Error("Questions are offline") }));

    const error = screen.getByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the questions");
    expect(error).toHaveTextContent("Questions are offline");
    expect(screen.queryByText("0 open questions")).not.toBeInTheDocument();
  });

  it("shows a spinner, not '0 open questions', while the questions load", () => {
    renderPanel(null, ctxFor(recordedChart(), { questions: [], questionsLoading: true }));

    expect(screen.getByText("Loading the questions…")).toBeInTheDocument();
    expect(screen.queryByText("0 open questions")).not.toBeInTheDocument();
  });

  it("shows the overview for a group that is no longer on the chart", () => {
    renderPanel({ kind: "group", id: "grp:gone" });

    expect(screen.getByText("Candidate campaigns")).toBeInTheDocument();
  });
});

describe("board details", () => {
  it("shows the board's number, status, campaign, opener and theory", () => {
    const { ctx } = renderPanel({ kind: "board", id: b1.id });

    expect(screen.getByRole("heading", { name: b1.title })).toBeInTheDocument();
    expect(screen.getByText(/opened by Alice Hunter/)).toBeInTheDocument();
    expect(screen.getByText(b1.theory)).toBeInTheDocument();
    expect(screen.getByText("high confidence")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: campaignOf(data).name }));
    expect(ctx.select).toHaveBeenCalledWith({ kind: "group", id: namedGroup(data).id });
  });

  it("focuses the chart on the board, and opens the board", () => {
    const { ctx } = renderPanel({ kind: "board", id: b1.id });

    fireEvent.click(screen.getByRole("button", { name: "Focus" }));
    fireEvent.click(screen.getByRole("button", { name: "Open board" }));

    expect(ctx.focus).toHaveBeenCalledWith({ kind: "board", id: b1.id });
    expect(ctx.openBoard).toHaveBeenCalledWith(b1.id);
  });

  it("says when a board has no theory yet, and where a hypothesis came from", () => {
    const d = recordedChart();
    d.boards = d.boards.map((b) => (b.id === b4.id ? { ...b, theory: "", theory_source: "hypothesis" as const } : b));
    renderPanel({ kind: "board", id: b4.id }, ctxFor(d));

    expect(screen.getByText(/No assessment or hypothesis written yet/)).toBeInTheDocument();
    expect(screen.getByText("From the board's latest hypothesis.")).toBeInTheDocument();
  });

  it("names a board's unnamed group as such", () => {
    renderPanel({ kind: "board", id: b4.id });

    expect(screen.getByRole("button", { name: "Unnamed group" })).toBeInTheDocument();
  });

  it("shows the shared observables, which other boards saw them, and opens one", () => {
    const domain = obsByValue(data, "cdn-update-service.net");
    const { ctx } = renderPanel({ kind: "board", id: b1.id });

    expect(screen.getByRole("button", { name: domain.value }).parentElement).toHaveTextContent("also on #2");
    expect(screen.getByRole("button", { name: "203.0.113.44" }).parentElement).toHaveTextContent("only here");
    fireEvent.click(screen.getByRole("button", { name: domain.value }));
    expect(ctx.select).toHaveBeenCalledWith({ kind: "observable", id: domain.id });
  });

  it("shows a board linked by a person, with who linked it and why", () => {
    const link = data.links[0]!;
    const { ctx } = renderPanel({ kind: "board", id: b5.id });

    expect(screen.getByText("same campaign")).toBeInTheDocument();
    expect(screen.getByText(`${link.by}: ${link.note}`)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "#2" }));
    expect(ctx.select).toHaveBeenCalledWith({ kind: "board", id: link.from });
  });

  it("says when nothing connects a board yet", () => {
    renderPanel({ kind: "board", id: "inv_loose" }, ctxFor(withLooseBoard("open")));

    expect(screen.getByText("Nothing connects this board to another yet.")).toBeInTheDocument();
  });

  it("lists the board's own IOCs and its TTP reports", () => {
    renderPanel({ kind: "board", id: b1.id });

    expect(screen.getByText("IOCs only on this board")).toBeInTheDocument();
    expect(screen.getByText(b1.iocs_here[0]!.value)).toBeInTheDocument();
    expect(screen.getByText(b1.ttps[0]!.key)).toBeInTheDocument();
    expect(screen.getByText("with management")).toBeInTheDocument();
  });

  it("says a board has no TTP reports yet", () => {
    renderPanel({ kind: "board", id: b5.id });

    expect(screen.getByText("None yet.")).toBeInTheDocument();
    expect(screen.queryByText("IOCs only on this board")).not.toBeInTheDocument();
  });

  it("marks an IOC candidate among the board's own IOCs", () => {
    const d = recordedChart();
    const ioc = b1.iocs_here[0]!;
    d.boards = d.boards.map((b) => (b.id === b1.id ? { ...b, iocs_here: [{ ...ioc, ioc: "candidate" as const }] } : b));
    renderPanel({ kind: "board", id: b1.id }, ctxFor(d));

    expect(screen.getByTitle("IOC candidate")).toHaveTextContent(ioc.value);
  });

  it("says when the board isn't on the chart at this date, and goes back", () => {
    const { ctx } = renderPanel({ kind: "board", id: "inv_gone" });

    expect(screen.getByText("That isn't on the chart at this date or in this view.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "← Overview" }));
    expect(ctx.select).toHaveBeenCalledWith(null);
  });
});

describe("questions on a details panel", () => {
  it("counts the open questions and shows the first; a click shows them all", () => {
    const { ctx } = renderPanel({ kind: "board", id: b4.id });

    const card = screen.getByRole("button", { name: /1 open question/ });
    expect(card).toHaveTextContent("Did d.ortiz's VPN session reach WKS-FIN-03");
    fireEvent.click(card);
    expect(ctx.showQuestions).toHaveBeenCalledWith(`investigation:${b4.id}`);
  });

  it("counts the answered ones too", () => {
    renderPanel({ kind: "observable", id: obsByValue(data, "192.0.2.200").id });

    expect(screen.getByText("· 1 answered or closed")).toBeInTheDocument();
  });

  it("opens the Ask form about the item", () => {
    const { ctx } = renderPanel({ kind: "board", id: b5.id });

    fireEvent.click(screen.getByRole("button", { name: "Ask" }));

    expect(ctx.ask).toHaveBeenCalledWith(`investigation:${b5.id}`);
  });

  it("says when nobody asked about the item", () => {
    renderPanel({ kind: "board", id: b5.id });

    expect(screen.getByText("No questions yet.")).toBeInTheDocument();
  });

  /** The chart's context when its questions failed to load; Try again calls `retryQuestions`. */
  const questionsFailed = (retryQuestions = vi.fn()) =>
    ctxFor(recordedChart(), { questions: [], questionsError: new Error("Questions are offline"), retryQuestions });

  it("says why the questions could not load, not that nobody asked", () => {
    renderPanel({ kind: "board", id: b4.id }, questionsFailed());

    const error = screen.getByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the questions");
    expect(error).toHaveTextContent("Questions are offline");
    expect(screen.queryByText("No questions yet.")).not.toBeInTheDocument();
  });

  it("loads the questions again on Try again", () => {
    const retryQuestions = vi.fn();
    renderPanel({ kind: "board", id: b4.id }, questionsFailed(retryQuestions));

    fireEvent.click(within(screen.getByTestId("load-error")).getByRole("button", { name: "Try again" }));

    expect(retryQuestions).toHaveBeenCalledTimes(1);
  });

  it("shows a spinner, not 'No questions yet', while the questions load", () => {
    renderPanel({ kind: "board", id: b5.id }, ctxFor(recordedChart(), { questions: [], questionsLoading: true }));

    expect(screen.getByText("Loading the questions…")).toBeInTheDocument();
    expect(screen.queryByText("No questions yet.")).not.toBeInTheDocument();
  });

  it("offers no Ask in the past", () => {
    renderPanel({ kind: "board", id: b5.id }, ctxFor(recordedChart(), { readOnly: true }));

    expect(screen.queryByRole("button", { name: "Ask" })).not.toBeInTheDocument();
  });
});

describe("observable details", () => {
  it("shows its type and IOC state, and the boards that saw it", () => {
    const domain = obsByValue(data, "cdn-update-service.net");
    const { ctx } = renderPanel({ kind: "observable", id: domain.id });

    expect(screen.getByRole("heading", { name: domain.value })).toBeInTheDocument();
    expect(screen.getByText("domain")).toBeInTheDocument();
    expect(screen.getByText("IOC")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: `#2 ${boardNo(data, 2).title}` }));
    expect(ctx.select).toHaveBeenCalledWith({ kind: "board", id: boardNo(data, 2).id });
  });

  it("focuses the chart on it", () => {
    const sprayer = obsByValue(data, "192.0.2.200");
    const { ctx } = renderPanel({ kind: "observable", id: sprayer.id });

    fireEvent.click(screen.getByRole("button", { name: "Focus" }));

    expect(ctx.focus).toHaveBeenCalledWith({ kind: "observable", id: sprayer.id });
  });

  it.each([
    ["from the domain", "cdn-update-service.net", "resolves to 203.0.113.44"],
    ["from the address (regression: it read backwards)", "203.0.113.44", "cdn-update-service.net resolves to it"],
  ])("as of a past day, shows the links to other values the chart drew then, seen %s", (_case, seen, reads) => {
    const domain = obsByValue(data, "cdn-update-service.net");
    const ip = obsByValue(data, "203.0.113.44");
    const d = {
      ...recordedChart(),
      relations: [{ from: domain.id, to: ip.id, verb: "resolves_to", label: "resolves to" }],
    };

    renderPanel({ kind: "observable", id: obsByValue(data, seen).id }, ctxFor(d, { readOnly: true }));

    expect(screen.getByRole("listitem", { name: (_n, el) => el.textContent === reads })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Link to another value" })).not.toBeInTheDocument();
  });

  describe("links to other values, today", () => {
    const domain = obsByValue(data, "cdn-update-service.net");
    const drawn = obsByValue(data, "203.0.113.44");
    const elsewhere = { ...drawn, id: "obs_elsewhere", value: "198.51.100.7" };
    const relation = (id: number, other: typeof drawn, direction: "out" | "in") => ({
      id,
      verb: "resolves_to",
      direction,
      other,
      evidence_ids: [],
      note: "",
    });
    const page = { relations: [relation(7, drawn, "out"), relation(8, elsewhere, "in")] };

    it("lists them, and goes to the other value when the chart draws it", async () => {
      const { ctx } = renderPanel({ kind: "observable", id: domain.id }, undefined, {
        "GET /observables/:id": page,
      });

      const list = await screen.findByRole("list", { name: `How ${domain.value} relates to other values` });
      expect(list).toHaveTextContent(`resolves to ${drawn.value}`);
      expect(list).toHaveTextContent(`${elsewhere.value} resolves to it`);
      expect(within(list).queryByRole("button", { name: elsewhere.value })).not.toBeInTheDocument();
      fireEvent.click(within(list).getByRole("button", { name: drawn.value }));
      expect(ctx.select).toHaveBeenCalledWith({ kind: "observable", id: drawn.id });
    });

    it("removes one, and the chart reloads", async () => {
      const { api, ctx } = renderPanel({ kind: "observable", id: domain.id }, undefined, {
        "GET /observables/:id": page,
        "DELETE /observable-relations/:id": { ok: true },
      });

      fireEvent.click(
        await screen.findByRole("button", { name: `Remove the link: ${domain.value} resolves to ${drawn.value}` }),
      );

      await waitFor(() => expect(ctx.refresh).toHaveBeenCalled());
      expect(api.called("DELETE /observable-relations/7")).toHaveLength(1);
      expect(latestToast()).toHaveTextContent("Removed the link");
    });

    it("links it to another value from the panel, says so and reloads the chart", async () => {
      const { api, ctx } = renderPanel({ kind: "observable", id: domain.id }, undefined, {
        "GET /workspaces/:ws/observables": [{ ...drawn, investigations: 1 }],
        "POST /observables/:id/relations": { id: 9 },
      });
      fireEvent.click(await screen.findByRole("button", { name: "Link to another value" }));

      fireEvent.change(screen.getByRole("textbox", { name: "The other value" }), { target: { value: "203.0" } });
      fireEvent.click(await screen.findByRole("button", { name: (n) => n.includes(drawn.value) }));
      fireEvent.click(screen.getByRole("button", { name: "Link them" }));

      await waitFor(() =>
        expect(latestToast()).toHaveTextContent(`Linked: ${domain.value} resolves to ${drawn.value}`),
      );
      expect(api.called(`POST /observables/${domain.id}/relations`)[0]?.body).toMatchObject({ to_id: drawn.id });
      expect(ctx.refresh).toHaveBeenCalled();
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    it("says when its links could not load, with Try again", async () => {
      renderPanel({ kind: "observable", id: domain.id }, undefined, {
        "GET /observables/:id": failOnce(page),
      });

      expect(await screen.findByText("Could not load its links")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      expect(
        await screen.findByRole("list", { name: `How ${domain.value} relates to other values` }),
      ).toBeInTheDocument();
    });

    it("says when there are none, and opens Link to another value", async () => {
      renderPanel({ kind: "observable", id: domain.id });

      expect(await screen.findByText(/Not linked to another value/)).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Link to another value" }));
      expect(screen.getByRole("dialog", { name: `Link ${domain.value} to another value` })).toBeInTheDocument();
    });
  });

  it("shows the suggestions to tag it on another board", () => {
    renderPanel({ kind: "observable", id: obsByValue(data, "203.0.113.44").id });

    expect(screen.getByText(suggestionFor(data, b5.id).reason)).toBeInTheDocument();
  });

  it("says when the observable isn't on the chart", () => {
    renderPanel({ kind: "observable", id: "obs_gone" });

    expect(screen.getByText("That isn't on the chart at this date or in this view.")).toBeInTheDocument();
  });
});

describe("suggested links", () => {
  const sugg = suggestionFor(data, b5.id);
  const body = { investigation_id: sugg.investigation_id, observable_id: sugg.observable_id };

  it("tags the observable on the board, and reloads the chart", async () => {
    const { api, ctx } = renderPanel({ kind: "suggestion", id: sugg.id }, undefined, {
      "POST /workspaces/:ws/chart/suggestions/accept": {},
    });

    fireEvent.click(screen.getByRole("button", { name: "Tag it and link" }));

    expect(await screen.findByText("Tagged 203.0.113.44 on #5")).toBeInTheDocument();
    expect(api.called(`POST /workspaces/${wsId}/chart/suggestions/accept`)[0]?.body).toEqual(body);
    expect(ctx.refresh).toHaveBeenCalled();
  });

  it("dismisses a suggestion for good", async () => {
    const { api, ctx } = renderPanel({ kind: "suggestion", id: sugg.id }, undefined, {
      "POST /workspaces/:ws/chart/suggestions/dismiss": {},
    });

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));

    expect(await screen.findByText("Dismissed; it won't be suggested again")).toBeInTheDocument();
    expect(api.called(`POST /workspaces/${wsId}/chart/suggestions/dismiss`)[0]?.body).toEqual(body);
    expect(ctx.refresh).toHaveBeenCalled();
  });

  it.each([
    ["Tag it and link", "accept"],
    ["Dismiss", "dismiss"],
  ])(
    "answers once when %s is clicked again before the chart reloads (regression: each click sent it again)",
    async (name, what) => {
      const refresh = vi.fn(() => new Promise<void>(() => undefined));
      const { api } = renderPanel({ kind: "suggestion", id: sugg.id }, ctxFor(recordedChart(), { refresh }), {
        [`POST /workspaces/:ws/chart/suggestions/${what}`]: {},
      });
      const button = screen.getByRole("button", { name });

      fireEvent.click(button);
      fireEvent.click(button);
      await waitFor(() => expect(refresh).toHaveBeenCalled());
      fireEvent.click(button);

      expect(api.called(`POST /workspaces/${wsId}/chart/suggestions/${what}`)).toHaveLength(1);
      expect(button).toBeDisabled();
    },
  );

  it("says why a suggestion could not be accepted, and lets the person try again", async () => {
    const { ctx } = renderPanel({ kind: "suggestion", id: sugg.id }, undefined, {
      "POST /workspaces/:ws/chart/suggestions/accept": reply(409, { detail: "The board is closed" }),
    });

    fireEvent.click(screen.getByRole("button", { name: "Tag it and link" }));

    expect(await screen.findByText("The board is closed")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Tag it and link" })).toBeEnabled());
    expect(ctx.refresh).not.toHaveBeenCalled();
  });

  it("says when someone already decided on the suggestion", () => {
    renderPanel({ kind: "suggestion", id: "sug:gone" });

    expect(screen.getByText("Already decided.")).toBeInTheDocument();
  });

  it("offers no decision in the past", () => {
    renderPanel({ kind: "suggestion", id: sugg.id }, ctxFor(recordedChart(), { readOnly: true }));

    expect(within(screen.getByText(/Suggested:/).closest(".lc-item")!).queryAllByRole("button")).toEqual([]);
  });
});

describe("details panels", () => {
  it.each<[string, ChartSelection]>([
    ["a board", { kind: "board", id: b1.id }],
    ["an observable", { kind: "observable", id: obsByValue(data, "d.ortiz").id }],
    ["a suggestion", { kind: "suggestion", id: suggestionFor(data, b5.id).id }],
    ["a campaign", { kind: "group", id: namedGroup(data).id }],
    ["an unnamed group", { kind: "group", id: unnamedGroup(data).id }],
  ])("go back to the overview from %s", (_case, sel) => {
    const { ctx } = renderPanel(sel);

    fireEvent.click(screen.getByRole("button", { name: "← Overview" }));

    expect(ctx.select).toHaveBeenCalledWith(null);
  });
});
