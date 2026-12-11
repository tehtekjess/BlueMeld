// A team's plan narrowed (SPEC 2.21): to what is still open, to the reader's own, to a tactic and to a requirement, all
// of it kept in the address.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Me, PlanList } from "@shared/types";
import meIntel from "../../test/fixtures/api/me-intel-lead.json";
import requirements from "../../test/fixtures/api/workspace-plan-requirements.json";
import { failOnce, nth, reply } from "../../test/render";
import {
  ALICE,
  answered,
  change,
  deciderPlanList,
  heaviestPlanList,
  hypothesis,
  LEE,
  planList,
  question,
  reopened,
  requirementIds,
  underRequirement,
  UNBROKEN,
} from "../../test/planList";
import {
  address,
  byPriority,
  cell,
  decider,
  goBack,
  group,
  hunter,
  LIST,
  listed,
  loaded,
  openLists,
  PLAN,
  press,
  questionsListed,
} from "./planTestKit";

const [one = "", two = ""] = requirementIds(1, 2);
const inn = hypothesis({ text: "It got in", tactic: "initial-access", requirement_ids: [one] });
const stays = hypothesis({ text: "It stays in", tactic: "persistence", requirement_ids: [two] });
const settled = hypothesis({ text: "It left", tactic: "impact", verdict: "refuted" });
const untested = hypothesis({ text: "It looks around", tactic: "discovery" });
const list: PlanList = planList({
  hypotheses: [inn, stays, settled, untested],
  questions: [
    question({ text: "Mine, open?", hypothesis_id: inn.id, owner: LEE, level: "high" }),
    question({ text: "Mine, answered?", hypothesis_id: inn.id, owner: LEE, level: "high", ...answered() }),
    question({ text: "Reopened?", hypothesis_id: stays.id, owner: ALICE, ...reopened() }),
    question({ text: "Answered?", hypothesis_id: settled.id, ...answered() }),
    question({ text: "Under a requirement?", level: "low", ...underRequirement(1) }),
  ],
});
const everything = [inn.text, stays.text, untested.text, settled.text].sort();

const toggle = (name: string) => screen.getByRole("button", { name });
const byRequirement = () => screen.getByRole("button", { name: /^Filter by requirement/ });
/** Tick a requirement, by its place, in the filter's list. */
async function tick(place: number): Promise<void> {
  await userEvent.click(byRequirement());
  await userEvent.click(screen.getByRole("checkbox", { name: new RegExp(`^${place}\\. `) }));
  await userEvent.keyboard("{Escape}");
}

async function open(at = "", o: { list?: PlanList; me?: Me } = {}) {
  const api = openLists({ list, at, ...o });
  await loaded();
  return api;
}

describe("What is still open on a plan", () => {
  it("is one press away: the hypotheses with an open question or still to be asked about, and those questions", async () => {
    await open();

    await press("Still open");

    expect(toggle("Still open")).toHaveAttribute("aria-pressed", "true");
    expect(listed()).toEqual([inn.text, stays.text, untested.text]);
    expect(questionsListed()).toEqual(["Mine, open?", "Reopened?", "Under a requirement?"]);
    expect(screen.getByText("3 of 4 hypotheses · 3 of 5 questions shown")).toBeInTheDocument();

    await press("Still open");
    expect(toggle("Still open")).toHaveAttribute("aria-pressed", "false");
    expect(listed().sort()).toEqual(everything);
  });

  it("is the questions left to answer by priority, with none folded away", async () => {
    await open();
    await byPriority();
    await press("Still open");

    expect(questionsListed()).toEqual(["Mine, open?", "Reopened?", "Under a requirement?"]);
    expect(screen.queryByRole("button", { name: /answered question/ })).not.toBeInTheDocument();
    expect(within(group("High")).getByText("1 question")).toBeInTheDocument(); // not "0 of 1 questions answered"
  });

  it("says so when every question is answered", async () => {
    const done = planList({
      hypotheses: [settled],
      questions: [question({ hypothesis_id: settled.id, ...answered() })],
    });
    await open("", { list: done });

    await press("Still open");
    expect(screen.getByText("Nothing is still open")).toBeInTheDocument();
    await byPriority();
    expect(screen.getByText("No question is still open")).toBeInTheDocument();

    await press("Show the whole plan");
    expect(screen.getByRole("button", { name: "1 answered question" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: LIST })).toHaveFocus(); // the button pressed is gone
  });
});

describe("One's own questions on a plan", () => {
  it("are one press away, with the hypotheses they are under", async () => {
    await open();

    await press("Mine");

    expect(listed()).toEqual([inn.text]);
    expect(questionsListed()).toEqual(["Mine, open?", "Mine, answered?"]);
    expect(screen.getByText("1 of 4 hypotheses · 2 of 5 questions shown")).toBeInTheDocument();
  });

  it("are counted as they show on each tactic's heading, and whole in the strip", async () => {
    const theirs = [
      question({ hypothesis_id: inn.id, owner: LEE }),
      question({ hypothesis_id: inn.id, owner: ALICE, ...answered() }),
      question({ hypothesis_id: inn.id, owner: ALICE, state: "suggested" }),
    ];
    await open("?tactic=initial-access", { list: planList({ hypotheses: [inn], questions: theirs }) });
    const heading = () => within(group("Initial access"));
    expect(heading().getByText("1 of 2 questions answered")).toBeInTheDocument(); // the tactic is all there
    expect(heading().getByText("1 suggested")).toBeInTheDocument();

    await press("Mine");

    expect(heading().getByText("1 question")).toBeInTheDocument();
    expect(heading().queryByText("1 suggested")).not.toBeInTheDocument();
    expect(cell("Initial access")).toHaveAccessibleName(/1 of 2 questions answered, 1 suggested/);
  });

  it("are what to work on next, once they are narrowed to those still open under a requirement", async () => {
    await open();
    await byPriority();

    await press("Mine");
    await press("Still open");
    await tick(1);

    expect(questionsListed()).toEqual(["Mine, open?"]);
    expect(screen.getByText("1 of 5 questions shown")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Low" })).not.toBeInTheDocument(); // nothing of that shows at Low
    expect(new URLSearchParams(address()).getAll("requirement")).toEqual([one]);
  });

  it.each([
    { who: "someone on the team", me: hunter, offered: 1, shows: [inn.text] },
    { who: "the Intel cell, who owns none of them", me: meIntel as unknown as Me, offered: 1, shows: [] },
    // a hunter's link shows Management the whole plan, rather than nothing
    { who: "not Management, who can't own one", me: decider, offered: 0, shows: everything },
  ])("are offered to $who", async ({ me, offered, shows }) => {
    await open("?mine=1", { me });

    expect(screen.queryAllByRole("button", { name: "Mine" })).toHaveLength(offered);
    expect(listed().sort()).toEqual(shows);
  });

  it("says when there are none, and when none is still open", async () => {
    const others = question({ text: "Alice's?", hypothesis_id: inn.id, owner: ALICE });
    const { unmount } = await open("?mine=1", { list: planList({ hypotheses: [inn], questions: [others] }) });
    expect(screen.getByText("None of the questions is yours yet")).toBeInTheDocument();
    expect(screen.queryByText(/no owner yet/)).not.toBeInTheDocument();
    unmount();

    const done = question({ hypothesis_id: inn.id, owner: LEE, ...answered() });
    const free = question({ hypothesis_id: inn.id });
    await open("?mine=1&open=1", { list: planList({ hypotheses: [inn], questions: [done, free] }) });
    expect(screen.getByText("You have no open questions")).toBeInTheDocument();
    // one that nobody has is there for the taking
    expect(screen.getByText("1 open question on the plan has no owner yet.")).toBeInTheDocument();
  });

  it("stand out by priority while they are left to answer", async () => {
    await open("?view=priority");

    const row = (text: string) => screen.getByText(text).closest("li");
    expect(row("Mine, open?")).toHaveClass("mine");
    expect(row("Reopened?")).not.toHaveClass("mine"); // Alice's
    await userEvent.click(screen.getAllByRole("button", { name: "1 answered question" })[0]!);
    expect(row("Mine, answered?")).not.toHaveClass("mine");
  });
});

describe("What would help answer a requirement", () => {
  it("is its hypotheses, their questions, and those straight under it", async () => {
    await open();
    expect(byRequirement()).toHaveTextContent("Requirement");

    await tick(1);

    expect(byRequirement()).toHaveAccessibleName("Filter by requirement: Requirement 1");
    expect(listed()).toEqual([inn.text]);
    expect(questionsListed()).toEqual(["Mine, open?", "Mine, answered?", "Under a requirement?"]);
    // asked under a requirement: how many show, since they are only some of them
    expect(within(group("Asked under a requirement")).getByText("1 question")).toBeInTheDocument();

    await tick(2);
    expect(byRequirement()).toHaveTextContent("2 requirements");
    expect(listed()).toEqual([inn.text, stays.text]);
  });

  it("lists the requirements in their order, by keyboard too, and gives the focus back", async () => {
    await open();
    byRequirement().focus();
    await userEvent.keyboard("{Enter}");
    expect(screen.getAllByRole("checkbox").map((b) => b.closest("label")!.textContent)).toEqual(
      requirements.requirements.map((r, i) => `${i + 1}. ${r.text}`),
    );

    await userEvent.tab();
    await userEvent.keyboard(" {Escape}");

    expect(listed()).toEqual([inn.text]);
    expect(byRequirement()).toHaveFocus();
  });

  it.each([
    { case: "there are none", answer: { ...requirements, requirements: [] } },
    { case: "they can't be loaded", answer: reply(500, { detail: "No" }) },
  ])("isn't offered while $case, and a link to one shows the whole plan", async ({ answer }) => {
    openLists({ list, at: `?requirement=${one}`, routes: { [`GET ${PLAN}/requirements`]: answer } });
    await loaded();

    expect(screen.queryByRole("button", { name: /^Filter by requirement/ })).not.toBeInTheDocument();
    expect(listed().sort()).toEqual(everything);
  });
});

describe("The tactic strip and the filters", () => {
  it("narrow the same list: each adds to the others, and the strip shows its part", async () => {
    await open("?tactic=initial-access");
    expect(cell("Initial access")).toHaveAttribute("aria-pressed", "true");

    await press("Still open");
    expect(questionsListed()).toEqual(["Mine, open?"]);
    await userEvent.click(cell("Persistence"));
    expect(questionsListed()).toEqual(["Reopened?"]);
    expect(toggle("Still open")).toHaveAttribute("aria-pressed", "true");

    await press("Clear");
    expect(cell("Persistence")).toHaveAttribute("aria-pressed", "false");
    expect(toggle("Still open")).toHaveAttribute("aria-pressed", "false");
    expect(listed().sort()).toEqual(everything);
    expect(screen.queryByRole("button", { name: "Clear" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: LIST })).toHaveFocus();
  });

  it("say when nothing matches them together, and show the whole plan again", async () => {
    await open("?tactic=persistence&mine=1");

    expect(screen.getByText("Nothing matches these filters")).toBeInTheDocument();
    expect(screen.getByText("0 of 4 hypotheses · 0 of 5 questions shown")).toBeInTheDocument();
    await press("Show the whole plan");
    expect(listed().sort()).toEqual(everything);
  });

  it("leave a tactic with no hypothesis to say so, whatever else is asked for", async () => {
    await open("?tactic=execution&open=1");

    expect(within(group("Execution")).getByText(/^No hypothesis yet/)).toBeInTheDocument();
  });

  it("give way to what waits for approval, and it to them", async () => {
    const idea = hypothesis({ text: "An idea", state: "suggested", requirement_ids: [one] });
    const waiting = planList({ hypotheses: [inn, { ...stays, change: change({ text: "x" }) }, idea], questions: [] });
    await open("?open=1", { list: waiting });
    // it is offered once the whole plan shows, as it would widen the list again
    expect(screen.queryByRole("button", { name: /waiting for approval/ })).not.toBeInTheDocument();
    await press("Clear");
    await userEvent.click(screen.getByRole("button", { name: "2 waiting for approval: show only these" }));
    expect(listed()).toEqual([stays.text, "An idea"]);
    expect(toggle("Still open")).toHaveAttribute("aria-pressed", "false");
    expect(address()).toBe("?waiting=1");

    await tick(1);
    expect(listed()).toEqual([inn.text, "An idea"]);
    expect(address()).toBe(`?requirement=${one}`);
  });

  it("are there as soon as there is something to narrow, and not on a plan with no questions", async () => {
    await open("", { list: planList({ hypotheses: [inn], questions: [] }) });

    expect(screen.queryByRole("group", { name: "Show only" })).not.toBeInTheDocument();
    await userEvent.click(cell("Initial access")); // the strip always is
    expect(screen.getByRole("button", { name: "Clear" })).toBeInTheDocument();
  });

  it("narrow the heaviest plan to one person's open questions under a requirement", async () => {
    const heavy = heaviestPlanList();
    const own = heavy.questions.map((q, i) => (i % 25 === 2 ? { ...q, owner: LEE } : q));
    await open("", { list: { ...heavy, questions: own } });

    await press("Mine");
    await press("Still open");
    await tick(1);

    const wanted = own.filter((q) => q.owner === LEE && q.status !== "answered");
    const tied = new Set(heavy.hypotheses.filter((h) => h.requirement_ids.includes(one)).map((h) => h.id));
    const expected = wanted.filter((q) => tied.has(q.hypothesis_id ?? "") || q.requirement?.id === one);
    expect(expected.length).toBeGreaterThan(1);
    expect(questionsListed().sort()).toEqual(expected.map((q) => q.text).sort());
    expect(screen.getByText(new RegExp(`· ${expected.length} of 300 questions shown$`))).toBeInTheDocument();
  });

  it("show the longest words there are", async () => {
    const long = requirements.requirements.map((r, i) => (i ? r : { ...r, text: UNBROKEN }));
    openLists({ list, routes: { [`GET ${PLAN}/requirements`]: { ...requirements, requirements: long } } });
    await loaded();

    await userEvent.click(byRequirement());

    expect(screen.getByRole("checkbox", { name: `1. ${UNBROKEN}` })).toBeInTheDocument();
  });
});

describe("The plan's address", () => {
  it("holds how the plan is arranged and what it is narrowed to, so that a link shows the same thing", async () => {
    const { unmount } = await open();
    await byPriority();
    await press("Still open");
    await press("Mine");
    await userEvent.click(cell("Initial access"));
    await tick(1);
    const link = address();
    expect(link).toBe(`?view=priority&open=1&mine=1&tactic=initial-access&requirement=${one}`);
    const shown = questionsListed();
    unmount();

    await open(link);

    expect(screen.getByRole("tab", { name: "By priority" })).toHaveAttribute("aria-selected", "true");
    expect(questionsListed()).toEqual(shown);
    for (const name of ["Still open", "Mine"]) expect(toggle(name)).toHaveAttribute("aria-pressed", "true");
    expect(cell("Initial access")).toHaveAttribute("aria-pressed", "true");
    expect(byRequirement()).toHaveTextContent("Requirement 1");
  });

  it("goes back a step at a time with Back, and forward again", async () => {
    await open();
    await byPriority();
    await press("Mine");
    expect(questionsListed()).toEqual(["Mine, open?"]); // the answered one is folded

    await goBack();
    expect(toggle("Mine")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("tab", { name: "By priority" })).toHaveAttribute("aria-selected", "true");
    await goBack();
    expect(listed().sort()).toEqual(everything);
    expect(address()).toBe("");

    await goBack(1);
    expect(screen.getByRole("tab", { name: "By priority" })).toHaveAttribute("aria-selected", "true");
  });

  it("keeps what else it holds, such as a system open beside the plan", async () => {
    await open("?system=sys_1");

    await press("Still open");
    expect(address()).toBe("?system=sys_1&open=1");
    await press("Clear");
    expect(address()).toBe("?system=sys_1");
  });

  it("is ignored as far as the plan no longer has what it names", async () => {
    await open("?view=sideways&tactic=gone&requirement=req_gone&waiting=1");

    expect(listed().sort()).toEqual(everything);
    expect(screen.queryByRole("button", { name: "Clear" })).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "By tactic" })).toHaveAttribute("aria-selected", "true");
    await press("Still open"); // and it is tidied up with the next choice
    expect(address()).toBe("?open=1");
  });

  it("narrows to what waits no longer once the last is decided, also for what is suggested later", async () => {
    const idea = hypothesis({ text: "An idea", state: "suggested" });
    let now = deciderPlanList({ hypotheses: [inn, idea] });
    const { reload } = openLists({ list: () => now, me: decider, at: "?waiting=1" });
    await loaded();
    expect(listed()).toEqual(["An idea"]);

    now = deciderPlanList({ hypotheses: [inn] });
    await reload();
    await waitFor(() => expect(listed()).toEqual([inn.text]));
    await waitFor(() => expect(address()).toBe(""));
    now = deciderPlanList({ hypotheses: [inn, { ...idea, id: "phy_later" }] });
    await reload();
    await waitFor(() => expect(listed()).toEqual([inn.text, "An idea"]));
  });

  it("shows no filter until the plan has loaded, and why it didn't", async () => {
    openLists({ list: failOnce(list, reply(500, { detail: "The server stopped." })), me: hunter, at: "?mine=1" });

    expect(await screen.findByText("The server stopped.")).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Show only" })).not.toBeInTheDocument();
    await press("Try again");
    await loaded();
    expect(listed()).toEqual([inn.text]);
  });

  it("follows the plan as it changes", async () => {
    let now = list;
    const { reload } = openLists({ list: () => now, me: hunter, at: "?mine=1&open=1" });
    await loaded();
    expect(questionsListed()).toEqual(["Mine, open?"]);

    const [first, ...rest] = list.questions;
    now = { ...list, questions: [{ ...first!, ...answered() }, ...rest] };
    await reload();

    await waitFor(() => expect(questionsListed()).toEqual([]));
    expect(screen.getByText("You have no open questions")).toBeInTheDocument();
  });
});

describe("A link to a question on a plan", () => {
  const asked = nth(list.questions, 2); // Reopened?
  const heavy = heaviestPlanList();
  const words = (text: string) => screen.getByText(text, { selector: ".plan-q-text" });

  it("leads to it: its words take the focus, and its row shows marked", async () => {
    await open(`#${asked.id}`);

    await waitFor(() => expect(words(asked.text)).toHaveFocus());
    expect(words(asked.text).closest("li")).toHaveClass("fresh");
  });

  it.each([
    { view: "by tactic", at: "", q: nth(heavy.questions, 150) },
    { view: "by priority", at: "?view=priority", q: nth(heavy.questions, 151) },
    { view: "under a requirement", at: "", q: nth(heavy.questions, 295) },
  ])("opens what it is folded in, $view, and nothing else", async ({ at, q }) => {
    await open(`${at}#${q.id}`, { list: heavy });

    await waitFor(() => expect(words(q.text)).toHaveFocus());
    expect(questionsListed().length).toBeLessThan(heavy.questions.length);
  });

  it("is of no use once the question has gone, and does nothing", async () => {
    await open("#pqn_gone");

    expect(listed().sort()).toEqual(everything);
    expect(document.body).toHaveFocus();
  });

  it("is over once the plan is narrowed", async () => {
    await open(`#${asked.id}`);
    await waitFor(() => expect(words(asked.text)).toHaveFocus());

    await press("Still open");

    expect(address()).toBe("?open=1");
    expect(toggle("Still open")).toHaveFocus();
  });
});
