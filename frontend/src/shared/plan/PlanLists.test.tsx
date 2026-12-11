import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { PlanHypothesis, PlanList } from "@shared/types";
import { failOnce, latestToast, nth, reply } from "../../test/render";
import { held } from "../../test/held";
import requirements from "../../test/fixtures/api/workspace-plan-requirements.json";
import {
  change,
  deciderPlanList,
  emptyPlanList,
  heaviestPlanList,
  hypothesis,
  LEE,
  oneWith,
  planList,
  planTactics,
  requirementIds,
  UNBROKEN,
} from "../../test/planList";
import { tacticGroups, waits } from "./hypotheses";
import { addButton, AT, cell, decider, group, LIST, listed, loaded, openLists, PLAN, row } from "./planTestKit";

const changed = (list: PlanList): PlanHypothesis => oneWith(list, (h) => h.change !== null);
const suggested = (list: PlanList): PlanHypothesis => oneWith(list, (h) => h.state === "suggested");
const HYP = `${PLAN}/hypotheses/:id`;

describe("The tactics of a team's plan", () => {
  it("has a cell for every tactic in the matrix's order, saying what each has", async () => {
    const list = planList({
      hypotheses: [
        hypothesis({ tactic: "initial-access" }),
        hypothesis({ tactic: "initial-access", change: change() }),
        hypothesis({ tactic: "impact", state: "suggested" }),
      ],
      tactics: planTactics({ "initial-access": 2, execution: 1 }),
    });
    openLists({ list });
    await loaded();

    const strip = within(screen.getByRole("region", { name: "Tactics" }));
    expect(strip.getAllByRole("button").map((b) => b.getAttribute("aria-label")!.split(":")[0])).toEqual(
      tacticGroups(list).map((g) => g.name),
    );
    expect(cell("Initial access")).toHaveAccessibleName(
      "Initial access: 2 hypotheses, 1 change waiting, 2 TTP reports",
    );
    expect(cell("Initial access")).toHaveAttribute("title", "How the actor got in");
    expect(cell("Impact")).toHaveAccessibleName("Impact: No hypothesis yet, 1 suggested");
    expect(strip.getByText("1 of 14 have a hypothesis")).toBeInTheDocument();
  });

  it("marks a tactic that has TTP reports and no hypothesis, and says how many do", async () => {
    openLists({
      list: emptyPlanList({
        hypotheses: [hypothesis({ tactic: "persistence" })],
        tactics: planTactics({ persistence: 1, execution: 1, impact: 2 }),
      }),
    });
    await loaded();

    expect(cell("Execution")).toHaveClass("is-unexpected");
    expect(cell("Impact")).toHaveClass("is-unexpected");
    expect(cell("Persistence")).not.toHaveClass("is-unexpected");
    expect(screen.getByText("2 tactics have TTP reports but no hypothesis")).toBeInTheDocument();
  });

  it("shows a tactic the server lists that BlueMeld has no words for", async () => {
    openLists({
      list: emptyPlanList({
        hypotheses: [hypothesis({ tactic: "new-tactic", text: "Something new" })],
        tactics: [{ id: "new-tactic", name: "New Tactic", ttp_reports: 1, not_expected: null }],
      }),
    });
    await loaded();

    expect(cell("New Tactic")).toHaveAccessibleName("New Tactic: 1 hypothesis, 1 TTP report");
    expect(within(group("New Tactic")).getByText("1 hypothesis · 1 TTP report")).toBeInTheDocument(); // for its gloss
    expect(listed(group("New Tactic"))).toEqual(["Something new"]);
  });

  it("shows one tactic alone when it is chosen, and all of them when it is chosen again", async () => {
    const list = planList();
    const here = list.hypotheses.filter((h) => h.tactic === "initial-access").map((h) => h.text);
    openLists({ list });
    await loaded();
    const all = listed();

    await userEvent.click(cell("Initial access"));
    expect(cell("Initial access")).toHaveAttribute("aria-pressed", "true");
    expect(listed()).toEqual(here);
    expect(screen.getByText(`${here.length} of 8 hypotheses · 3 of 13 questions shown`)).toBeInTheDocument();
    // it can't be folded while it is alone, so it has no fold button
    expect(within(group("Initial access")).queryByRole("button", { expanded: true })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Fold every tactic" })).not.toBeInTheDocument();

    await userEvent.click(cell("Initial access"));
    expect(cell("Initial access")).toHaveAttribute("aria-pressed", "false");
    expect(listed()).toEqual(all);

    // it is named among the filters too, which the strip may be out of sight of
    await userEvent.click(cell("Initial access"));
    const only = screen.getByRole("button", { name: "Only Initial access" });
    expect(only).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(only);
    expect(listed()).toEqual(all);
    expect(screen.getByRole("heading", { name: LIST })).toHaveFocus(); // the button pressed is gone
  });

  it("goes from one tactic to another, and back to all of them from the list", async () => {
    openLists();
    await loaded();
    const all = listed();
    await userEvent.click(cell("Initial access"));
    await userEvent.click(cell("Exfiltration"));
    expect(cell("Initial access")).toHaveAttribute("aria-pressed", "false");
    expect(listed()).toEqual(listed(group("Exfiltration")));

    await userEvent.click(screen.getByRole("button", { name: "Clear" }));

    expect(listed()).toEqual(all);
    expect(screen.queryByRole("button", { name: "Clear" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: LIST })).toHaveFocus(); // the button pressed is gone
  });

  it("is chosen and left by keyboard", async () => {
    openLists();
    await loaded();

    cell("Persistence").focus();
    await userEvent.keyboard("{Enter}");
    expect(cell("Persistence")).toHaveAttribute("aria-pressed", "true");
    expect(cell("Persistence")).toHaveFocus();
    await userEvent.keyboard(" ");
    expect(cell("Persistence")).toHaveAttribute("aria-pressed", "false");
  });

  it.each([
    { reports: 0, says: "No hypothesis yet. What do you think the actor did at this stage?" },
    { reports: 1, says: "No hypothesis yet, though 1 TTP report is filed under Impact." },
    { reports: 3, says: "No hypothesis yet, though 3 TTP reports are filed under Impact." },
  ])("says what is missing from a tactic chosen with $reports TTP reports and no hypothesis", async (c) => {
    openLists({ list: planList({ tactics: planTactics({ impact: c.reports }) }) });
    await loaded();

    await userEvent.click(cell("Impact"));

    expect(within(group("Impact")).getByText(c.says)).toBeInTheDocument();
    expect(
      within(group("Impact")).getByRole("button", { name: "Suggest a hypothesis under Impact" }),
    ).toBeInTheDocument();
  });

  it("counts the TTP reports filed meanwhile, read again every so often where no live message tells of them", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      let reports = 1;
      const list = planList();
      openLists({
        list: () => ({ ...list, tactics: planTactics({ impact: reports }) }),
        pollMs: 30_000,
      });
      await loaded();
      expect(cell("Impact")).toHaveAccessibleName("Impact: No hypothesis yet, 1 TTP report");

      reports = 2;
      await vi.advanceTimersByTimeAsync(30_500);

      await waitFor(() => expect(cell("Impact")).toHaveAccessibleName("Impact: No hypothesis yet, 2 TTP reports"));
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("The hypotheses of a team's plan", () => {
  it("lists them under their tactics in the matrix's order, those suggested after those on the plan", async () => {
    const list = planList();
    openLists({ list });
    await loaded();

    const groups = tacticGroups(list).filter((g) => g.hypotheses.length > 0);
    expect(listed()).toEqual(groups.flatMap((g) => g.hypotheses.map((h) => h.text)));
    for (const g of groups) expect(listed(group(g.name))).toEqual(g.hypotheses.map((h) => h.text));
    const current = list.hypotheses.filter((h) => h.state === "current").length;
    expect(screen.getByText(`${current} hypotheses · 4 of 13 questions answered · 4 in progress`)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^4 waiting for approval/ })).toBeInTheDocument();
  });

  it("shows a hypothesis's words, why, what testing has shown and the requirements it supports", async () => {
    const h = hypothesis({
      text: "The actor takes data out",
      why: "412 MB left FS-01.",
      verdict: "supported",
      requirement_ids: requirementIds(1, 3),
    });
    openLists({ list: planList({ hypotheses: [h] }) });
    await loaded();

    const here = within(row(h.text));
    expect(here.getByText("Why: 412 MB left FS-01.")).toBeInTheDocument();
    expect(here.getByText("Supported")).toBeInTheDocument();
    const chips = within(here.getByRole("list", { name: "Requirements it would help answer" })).getAllByRole(
      "listitem",
    );
    expect(chips.map((c) => c.textContent)).toEqual(["Requirement 1", "Requirement 3"]);
    expect(nth(chips, 1)).toHaveAttribute("title", nth(requirements.requirements, 2).text);
  });

  it("shows no more than its words and its verdict when that is all there is", async () => {
    openLists({ list: planList({ hypotheses: [hypothesis({ text: "Bare", verdict: "refuted" })] }) });
    await loaded();

    expect(row("Bare")).toHaveTextContent(/^BareRefutedNo questions yet\.Suggest a question$/);
    expect(within(screen.getByRole("region", { name: LIST })).getByText("1 hypothesis")).toBeInTheDocument();
    // one tactic has nothing to fold together with
    expect(screen.queryByRole("button", { name: "Fold every tactic" })).not.toBeInTheDocument();
  });

  it("folds a tactic to its heading, and opens it again, by keyboard", async () => {
    const list = planList({ tactics: planTactics({ "initial-access": 2 }) });
    const here = list.hypotheses.filter((h) => h.tactic === "initial-access").map((h) => h.text);
    openLists({ list });
    await loaded();
    const fold = within(group("Initial access")).getByRole("button", { name: "Initial access" });
    expect(fold).toHaveAttribute("aria-expanded", "true");
    expect(within(group("Initial access")).getByText("How the actor got in")).toBeInTheDocument();

    fold.focus();
    await userEvent.keyboard("{Enter}");
    expect(fold).toHaveAttribute("aria-expanded", "false");
    expect(fold).toHaveFocus();
    expect(listed(group("Initial access"))).toEqual([]);
    expect(
      within(group("Initial access")).getByText("2 hypotheses · 2 of 3 questions answered · 2 TTP reports"),
    ).toBeInTheDocument();

    await userEvent.keyboard("{Enter}");
    expect(listed(group("Initial access"))).toEqual(here);
  });

  it("folds every tactic at once, and opens them again", async () => {
    openLists();
    await loaded();
    const all = listed();

    await userEvent.click(screen.getByRole("button", { name: "Fold every tactic" }));
    expect(listed()).toEqual([]);
    // what waits for a decision still shows
    expect(within(group("Lateral movement")).getByText("1 change waiting")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Open every tactic" }));
    expect(listed()).toEqual(all);
  });

  it("opens a long plan folded, every tactic in view, and opens any of them in full", async () => {
    const list = heaviestPlanList();
    openLists({ list });
    await loaded();

    expect(screen.getByText("100 hypotheses · 100 of 300 questions answered")).toBeInTheDocument();
    expect(screen.getByText("20 waiting for approval")).toBeInTheDocument();
    expect(listed()).toEqual([]);
    // the fourteen tactics, and the questions asked under a requirement
    expect(document.querySelectorAll(".plan-group-head [aria-expanded='false']")).toHaveLength(15);
    await userEvent.click(within(group("Impact")).getByRole("button", { name: "Impact" }));
    expect(listed()).toEqual(list.hypotheses.filter((h) => h.tactic === "impact").map((h) => h.text));

    // choosing a tactic opens it, folded or not
    await userEvent.click(cell("Reconnaissance"));
    const there = list.hypotheses.filter((h) => h.tactic === "reconnaissance");
    expect(listed()).toEqual(there.map((h) => h.text));
    expect(there.some((h) => h.text.includes(UNBROKEN))).toBe(true);
  });

  it("starts an empty plan with what a hypothesis is and the first thing to do", async () => {
    openLists({ list: emptyPlanList({ decides: true }) });
    await loaded();

    expect(screen.getByText("No hypotheses yet")).toBeInTheDocument();
    expect(screen.getByText(/your best guess at what is happening/)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /: No hypothesis yet$/ })).toHaveLength(14);
    await userEvent.click(screen.getByRole("button", { name: "Add a hypothesis" }));
    expect(screen.getByRole("dialog", { name: "Add a hypothesis" })).toBeInTheDocument();
  });

  it("shows that it is loading, and nothing else meanwhile", async () => {
    const slow = held(planList());
    openLists({ list: slow.handler });

    await waitFor(() => expect(slow.waiting()).toBe(1));
    expect(screen.getByText("Loading…")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    slow.release(0);
    await loaded();
    expect(screen.queryByText("Loading…")).not.toBeInTheDocument();
  });

  it("waits for the requirements too, so that what each hypothesis supports doesn't show up late", async () => {
    const slow = held(requirements);
    const list = planList();
    openLists({ list, routes: { [`GET ${PLAN}/requirements`]: slow.handler } });

    await screen.findByRole("button", { name: "Suggest for the plan" }); // the list is there
    expect(screen.getByText("Loading…")).toBeInTheDocument();
    slow.release(0);
    await loaded();
    expect(screen.getAllByText("Requirement 3").length).toBeGreaterThan(0);
  });

  it("says why the hypotheses didn't load, and tries again", async () => {
    openLists({ list: failOnce(planList(), reply(500, { detail: "The server stopped." })) });

    expect(await screen.findByText("Could not load the hypotheses and questions")).toBeInTheDocument();
    expect(screen.getByText("The server stopped.")).toBeInTheDocument();
    expect(screen.queryByText("No hypotheses yet")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    await loaded();
    expect(listed()).not.toEqual([]);
  });

  it("still lists the hypotheses when the requirements can't be loaded", async () => {
    const list = planList();
    openLists({ list, routes: { [`GET ${PLAN}/requirements`]: reply(500, { detail: "The server stopped." }) } });
    await loaded();

    expect(listed()).toHaveLength(list.hypotheses.length);
    expect(screen.queryByRole("list", { name: "Requirements it would help answer" })).not.toBeInTheDocument();
  });

  it("says that a change sets other requirements when they can't be loaded, not that it changes nothing", async () => {
    const h = hypothesis({ requirement_ids: [], change: change({ requirement_ids: requirementIds(1) }) });
    openLists({
      list: deciderPlanList({ hypotheses: [h] }),
      routes: { [`GET ${PLAN}/requirements`]: reply(500, { detail: "The server stopped." }) },
    });
    await loaded();

    expect(within(row(h.text)).getByText("It changes these, but they could not be loaded.")).toBeInTheDocument();
  });

  it("follows the plan as it changes", async () => {
    let list = planList();
    const { reload } = openLists({ list: () => list });
    await loaded();
    const h = suggested(list);

    list = { ...list, hypotheses: list.hypotheses.map((x) => (x.id === h.id ? { ...x, state: "current" } : x)) };
    await reload();

    await waitFor(() => expect(within(row(h.text)).getByText("Testing")).toBeInTheDocument());
    expect(within(row(h.text)).queryByText("Waiting for approval")).not.toBeInTheDocument();
  });
});

describe("What waits for approval on a team's plan", () => {
  it("shows who suggested a hypothesis, and lets someone who decides approve it", async () => {
    const list = deciderPlanList();
    const h = suggested(list);
    const answer = held(h);
    const api = openLists({ list, routes: { [`POST ${HYP}/approve`]: answer.handler } });
    await loaded();

    const here = within(row(h.text));
    expect(here.getByText("Waiting for approval")).toBeInTheDocument();
    expect(here.getByText(/^Suggested by Lee Park, .+ ago$/)).toBeInTheDocument(); // Mara needn't be told who decides
    expect(here.queryByText("Testing")).not.toBeInTheDocument(); // it isn't being tested yet
    expect(here.queryByRole("button", { name: /Edit|Withdraw/ })).not.toBeInTheDocument();
    await userEvent.click(here.getByRole("button", { name: "Approve" }));
    // one decision at a time, and it shows that it is working
    expect(here.getByRole("button", { name: "Approve" })).toBeDisabled();
    expect(here.getByRole("button", { name: "Decline" })).toBeDisabled();
    answer.release(0);

    await waitFor(() => expect(latestToast()).toHaveTextContent("Hypothesis approved: it is on the plan"));
    expect(api.called(`POST ${AT}/hypotheses/${h.id}/approve`)).toHaveLength(1);
    expect(api.called(`GET ${AT}/list`)).toHaveLength(2);
  });

  it("lets someone who decides decline a suggested hypothesis, and says why it couldn't", async () => {
    const list = deciderPlanList();
    const h = suggested(list);
    const api = openLists({
      list,
      routes: { [`POST ${HYP}/decline`]: failOnce({ ok: true }, reply(409, { detail: "It is already decided" })) },
    });
    await loaded();

    await userEvent.click(within(row(h.text)).getByRole("button", { name: "Decline" }));
    await waitFor(() => expect(latestToast()).toHaveTextContent("It is already decided"));
    await userEvent.click(within(row(h.text)).getByRole("button", { name: "Decline" }));
    await waitFor(() => expect(latestToast()).toHaveTextContent("Hypothesis declined"));
    expect(api.called(`POST ${AT}/hypotheses/${h.id}/decline`)).toHaveLength(2);
  });

  it("shows a suggested change against what it would change, and decides it by its own id", async () => {
    const h = hypothesis({
      text: "The actor moves over SMB",
      why: "One logon.",
      tactic: "lateral-movement",
      requirement_ids: requirementIds(1, 2),
      change: change({
        text: "The actor moves over SMB and RDP",
        why: "",
        tactic: "execution",
        requirement_ids: requirementIds(2, 4),
      }),
    });
    const api = openLists({
      list: deciderPlanList({ hypotheses: [h] }),
      routes: { [`POST ${HYP}/approve`]: h, [`POST ${HYP}/decline`]: { ok: true } },
    });
    await loaded();

    const here = within(row(h.text));
    expect(here.getByText("Testing")).toBeInTheDocument(); // it goes on meanwhile
    expect(here.getByText(/^Suggested by Alice Hunter, /)).toBeInTheDocument();
    const value = (name: string) => here.getByText(name).nextElementSibling!;
    expect(value("Hypothesis").querySelector("ins")).toHaveTextContent("and RDP");
    expect(value("Hypothesis")).toHaveTextContent("The actor moves over SMB and RDP");
    expect(value("Tactic").querySelector("del")).toHaveTextContent("Lateral movement");
    expect(value("Tactic").querySelector("ins")).toHaveTextContent("Execution");
    expect(value("Why").querySelector("del")).toHaveTextContent("One logon.");
    expect(value("Why").querySelector("ins")).toBeNull();
    expect(value("Requirements").querySelector("ins")).toHaveTextContent("Requirement 4");
    expect(value("Requirements").querySelector("del")).toHaveTextContent("Requirement 1");

    await userEvent.click(here.getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(latestToast()).toHaveTextContent("Change approved"));
    await userEvent.click(here.getByRole("button", { name: "Decline" }));
    await waitFor(() => expect(latestToast()).toHaveTextContent("Change declined"));
    expect(api.called(`POST ${AT}/hypotheses/${h.change!.id}/approve`)).toHaveLength(1);
    expect(api.called(`POST ${AT}/hypotheses/${h.change!.id}/decline`)).toHaveLength(1);
  });

  it("shows only what a change sets, and says when the hypothesis says it already", async () => {
    const one = hypothesis({ text: "One", change: change({ why: "New reason" }) });
    const same = hypothesis({ text: "Same", change: change({ text: "Same" }) });
    openLists({ list: deciderPlanList({ hypotheses: [one, same] }) });
    await loaded();

    const terms = within(row("One")).getAllByRole("term");
    expect(terms.map((t) => t.textContent)).toEqual(["Why"]);
    expect(within(row("Same")).getByText("The hypothesis says this already.")).toBeInTheDocument();
    expect(within(row("Same")).getByRole("button", { name: "Decline" })).toBeInTheDocument();
  });

  it("keeps what a change takes out apart from what it puts in (regression: the last words ran together)", async () => {
    const h = hypothesis({ text: "The actor moves over SMB.", change: change({ text: "The actor moves over RDP." }) });
    openLists({ list: planList({ hypotheses: [h] }) });
    await loaded();

    expect(within(row(h.text)).getByText("Hypothesis").nextElementSibling!.textContent).toBe(
      "The actor moves over SMB. RDP.",
    );
  });

  it("gives a hunter no buttons on someone else's suggestion, and Withdraw on their own", async () => {
    const list = planList();
    const own = suggested(list);
    expect(own.by.id).toBe(LEE.id);
    const others = changed(list);
    const api = openLists({ list, routes: { [`POST ${HYP}/withdraw`]: { ok: true } } });
    await loaded();

    expect(within(row(others.text)).queryByRole("button", { name: /Approve|Decline|Withdraw/ })).toBeNull();
    expect(within(row(own.text)).queryByRole("button", { name: /Approve|Decline/ })).toBeNull();
    expect(
      within(row(own.text)).getByText(/^Suggested by you, .+ ago · Management or the Fusion cell decides$/),
    ).toBeInTheDocument();
    await userEvent.click(within(row(own.text)).getByRole("button", { name: "Withdraw" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("Your hypothesis withdrawn"));
    expect(api.called(`POST ${AT}/hypotheses/${own.id}/withdraw`)).toHaveLength(1);
  });

  it("lets a hunter withdraw their own change, by its own id", async () => {
    const h = hypothesis({ text: "Mine to change", change: change({ by: LEE, text: "Changed" }) });
    const api = openLists({
      list: planList({ hypotheses: [h] }),
      routes: { [`POST ${HYP}/withdraw`]: { ok: true } },
    });
    await loaded();

    await userEvent.click(within(row(h.text)).getByRole("button", { name: "Withdraw" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("Your change withdrawn"));
    expect(api.called(`POST ${AT}/hypotheses/${h.change!.id}/withdraw`)).toHaveLength(1);
  });

  it("is decided by keyboard", async () => {
    const list = deciderPlanList({ hypotheses: [hypothesis({ text: "New", state: "suggested" })] });
    const api = openLists({ list, routes: { [`POST ${HYP}/approve`]: list.hypotheses[0] } });
    await loaded();

    const approve = within(row("New")).getByRole("button", { name: "Approve" });
    expect(approve).toHaveAccessibleDescription("New"); // which one it approves
    approve.focus();
    await userEvent.tab();
    expect(within(row("New")).getByRole("button", { name: "Decline" })).toHaveFocus();
    await userEvent.tab({ shift: true });
    await userEvent.keyboard("{Enter}");

    await waitFor(() => expect(api.called(`POST ${AT}/hypotheses/${list.hypotheses[0]!.id}/approve`)).toHaveLength(1));
  });
});

describe("Showing only what waits for approval", () => {
  const onlyWaiting = () => userEvent.click(screen.getByRole("button", { name: /waiting for approval: show only/ }));

  it("lists the suggested and those with a change suggested, open, and goes back to all of them", async () => {
    const list = heaviestPlanList({ decides: true });
    openLists({ list });
    await loaded();
    expect(listed()).toEqual([]); // a long plan opens folded

    await onlyWaiting();

    // those that wait, and those a question waits under
    const asked = new Set(list.questions.filter(waits).map((q) => q.hypothesis_id));
    const shown = tacticGroups(list).flatMap((g) => g.hypotheses.filter((h) => waits(h) || asked.has(h.id)));
    expect(shown.filter(waits)).toHaveLength(10);
    expect(listed()).toEqual(shown.map((h) => h.text));
    expect(screen.getAllByRole("button", { name: "Approve" })).toHaveLength(20);
    expect(screen.getByText("20 waiting for approval")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Add a hypothesis under/ })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: LIST })).toHaveFocus(); // the button pressed is gone

    await userEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(listed()).toEqual([]); // folded, as it was
    expect(screen.getByRole("button", { name: /waiting for approval: show only/ })).toBeInTheDocument();
  });

  it("gives way to a tactic that is chosen", async () => {
    const list = deciderPlanList();
    openLists({ list });
    await loaded();
    await onlyWaiting();

    await userEvent.click(cell("Exfiltration"));

    expect(listed()).toEqual(list.hypotheses.filter((h) => h.tactic === "exfiltration").map((h) => h.text));
  });

  it("goes back to all of them once the last is decided", async () => {
    const waiting = hypothesis({ text: "New", state: "suggested" });
    const other = hypothesis({ text: "Other", tactic: "impact" });
    let list = deciderPlanList({ hypotheses: [other, waiting] });
    const { reload } = openLists({ list: () => list, me: decider });
    await loaded();
    await onlyWaiting();
    expect(listed()).toEqual(["New"]);

    list = deciderPlanList({ hypotheses: [other, { ...waiting, state: "current" }] });
    await reload();

    await waitFor(() => expect(listed()).toEqual(["New", "Other"]));
    expect(screen.queryByRole("button", { name: /waiting/ })).not.toBeInTheDocument();
  });

  it("isn't offered while nothing waits", async () => {
    openLists({ list: planList({ hypotheses: [hypothesis()] }) });
    await loaded();

    expect(screen.queryByRole("button", { name: /waiting/ })).not.toBeInTheDocument();
  });
});

describe("The focus, once the button that had it is gone", () => {
  it("goes to the hypothesis that was approved, which is still there", async () => {
    const h = hypothesis({ text: "New", state: "suggested" });
    let list = deciderPlanList({ hypotheses: [h] });
    openLists({
      list: () => list,
      me: decider,
      routes: {
        [`POST ${HYP}/approve`]: () => {
          list = deciderPlanList({ hypotheses: [{ ...h, state: "current" }] });
          return list.hypotheses[0];
        },
      },
    });
    await loaded();

    await userEvent.click(within(row("New")).getByRole("button", { name: "Approve" }));

    await waitFor(() => expect(within(row("New")).getByText("Testing")).toBeInTheDocument());
    await waitFor(() => expect(within(row("New")).getByRole("heading", { name: "New" })).toHaveFocus());
  });

  it("goes to the list's heading when what was decided is gone", async () => {
    const h = hypothesis({ text: "New", state: "suggested" });
    let list = deciderPlanList({ hypotheses: [h, hypothesis({ text: "Other" })] });
    openLists({
      list: () => list,
      me: decider,
      routes: {
        [`POST ${HYP}/decline`]: () => {
          list = deciderPlanList({ hypotheses: [hypothesis({ text: "Other" })] });
          return { ok: true };
        },
      },
    });
    await loaded();

    await userEvent.click(within(row("New")).getByRole("button", { name: "Decline" }));

    await waitFor(() => expect(listed()).toEqual(["Other"]));
    await waitFor(() => expect(screen.getByRole("heading", { name: LIST })).toHaveFocus());
  });

  it("goes to the list's heading when a dialog closes whose opener is gone", async () => {
    let list = emptyPlanList({ decides: true });
    openLists({
      list: () => list,
      me: decider,
      routes: {
        [`POST ${PLAN}/hypotheses`]: () => {
          list = deciderPlanList({ hypotheses: [hypothesis({ text: "First" })] });
          return list.hypotheses[0];
        },
      },
    });
    await loaded();
    await userEvent.click(screen.getByRole("button", { name: "Add a hypothesis" })); // the empty plan's own
    const here = within(screen.getByRole("dialog"));
    await userEvent.type(here.getByRole("textbox", { name: "What you think the actor did" }), "First");
    await userEvent.selectOptions(here.getByRole("combobox", { name: "Tactic" }), "impact");
    await userEvent.click(here.getByRole("button", { name: "Add" }));

    await waitFor(() => expect(listed()).toEqual(["First"]));
    await waitFor(() => expect(screen.getByRole("heading", { name: LIST })).toHaveFocus());
  });
});

describe("Who may change a hypothesis on a team's plan", () => {
  const onPlan = hypothesis({ text: "On the plan" });
  const withChange = hypothesis({ text: "Alice's change waits", change: change({ text: "x" }) });
  const withOwn = hypothesis({ text: "My change waits", change: change({ by: LEE, text: "x" }) });
  const mine = hypothesis({ text: "Mine, suggested", state: "suggested", by: LEE });
  const theirs = hypothesis({ text: "Alice's, suggested", state: "suggested" });
  const hypotheses = [onPlan, withChange, withOwn, mine, theirs];
  const pencil = (text: string) =>
    within(row(text))
      .queryByRole("button", { name: /^(Edit|Suggest a change)/ })
      ?.getAttribute("aria-label");

  it("lets someone who decides edit any on the plan, whatever waits on it, and none still suggested", async () => {
    openLists({ list: deciderPlanList({ hypotheses }) });
    await loaded();

    expect(hypotheses.map((h) => pencil(h.text))).toEqual([
      "Edit the hypothesis",
      "Edit the hypothesis",
      "Edit the hypothesis",
      undefined,
      undefined,
    ]);
  });

  it("lets a hunter suggest a change to any on the plan, but one that someone else's change waits on", async () => {
    openLists({ list: planList({ hypotheses }) });
    await loaded();

    expect(hypotheses.map((h) => pencil(h.text))).toEqual([
      "Suggest a change to the hypothesis",
      undefined, // the change that waits shows under it
      "Suggest a change to the hypothesis",
      "Edit your suggestion",
      undefined,
    ]);
  });

  it.each([
    { who: "someone who decides", list: deciderPlanList(), add: "Add a hypothesis", short: "Add" },
    { who: "a hunter", list: planList(), add: "Suggest a hypothesis", short: "Suggest" },
  ])("offers $who to $add, under each tactic and for the page", async ({ list, add, short }) => {
    openLists({ list });
    await loaded();

    expect(addButton()).toHaveTextContent(new RegExp(`^${short}$`));
    expect(addButton()).toHaveClass("btn-primary");
    const under = within(group("Persistence")).getByRole("button", { name: `${add} under Persistence` });
    expect(under).toHaveTextContent(new RegExp(`^${short}$`));
    expect(document.querySelectorAll(".btn-primary")).toHaveLength(1);
  });
});
