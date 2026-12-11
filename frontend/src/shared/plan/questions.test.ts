import { describe, expect, it } from "vitest";
import type { PlanLevel, PlanQuestion } from "@shared/types";
import {
  ALICE,
  answered,
  hypothesis,
  LEE,
  planList,
  question,
  questionChange,
  reopened,
  requirementIds,
  underRequirement,
  worked,
} from "../../test/planList";
import {
  answeredWords,
  canMove,
  changedQuestion,
  movedQuestions,
  questionActs,
  questionChangeShown,
  questionCounts,
  questionDraft,
  servingRequirement,
  servingWords,
  standingOf,
  underHypothesis,
  type QuestionDraft,
  type Serving,
} from "./questions";

/** What serves a requirement that nothing does. */
const NOTHING: Serving = { hypotheses: 0, questions: 0, answered: 0, investigations: 0, reports: 0 };

function wordsFor(serving: Serving): string[] {
  return servingWords(serving, { one: "investigation", many: "investigations" });
}

describe("Where a question stands", () => {
  const open = worked();
  const draft = worked({ status: "draft" });
  const closed = worked({ status: "closed" });

  it.each([
    { what: "an open one that nothing works", q: question({ rows: 2 }), stands: "open" },
    { what: "an open one whose investigation plan is under way", q: question({ rows_started: 1 }), stands: "working" },
    { what: "one reopened whose plan is", q: question({ ...reopened(), rows_started: 1 }), stands: "reopened" },
    {
      what: "an open one worked in an open investigation",
      q: question({ investigations: [closed, open] }),
      stands: "working",
    },
    {
      what: "an open one whose investigations aren't open",
      q: question({ investigations: [closed, draft] }),
      stands: "open",
    },
    { what: "a reopened one worked again", q: question({ ...reopened(), investigations: [open] }), stands: "reopened" },
    { what: "a reopened one", q: question({ ...reopened(), investigations: [closed] }), stands: "reopened" },
    {
      what: "an answered one, whatever is open",
      q: question({ ...answered(), investigations: [open] }),
      stands: "answered",
    },
  ])("$what is $stands", ({ q, stands }) => {
    expect(standingOf(q)).toBe(stands);
  });
});

describe("Counting a plan's questions", () => {
  it("counts those on the plan, and as answered those that are answered now", () => {
    const questions = [
      question(answered()),
      question(reopened()), // not really answered
      question(),
      question({ state: "suggested" }), // not on the plan yet
      question({ change: questionChange({ text: "Other words?" }) }),
    ];

    expect(questionCounts(questions)).toEqual({ questions: 4, answered: 1 });
    expect(questionCounts([])).toEqual({ questions: 0, answered: 0 });
  });

  it.each([
    { questions: 0, answered: 0, says: "" },
    { questions: 1, answered: 1, says: "1 of 1 question answered" },
    { questions: 3, answered: 0, says: "0 of 3 questions answered" },
  ])("says '$says' of $answered answered of $questions", ({ says, ...counts }) => {
    expect(answeredWords(counts)).toBe(says);
  });

  it("finds what would help answer a requirement: its hypotheses, the questions under those and straight under it", () => {
    const [first] = requirementIds(1);
    const tied = hypothesis({ requirement_ids: requirementIds(1, 2) });
    const other = hypothesis({ requirement_ids: requirementIds(2) });
    const idea = hypothesis({ requirement_ids: requirementIds(1), state: "suggested" });
    const list = planList({
      hypotheses: [tied, other, idea],
      questions: [
        question({ hypothesis_id: tied.id, ...answered() }),
        question({ hypothesis_id: tied.id }),
        question({ hypothesis_id: tied.id, state: "suggested" }),
        question({ hypothesis_id: other.id, ...answered() }),
        question({ ...underRequirement(1), ...answered() }),
        question({ ...underRequirement(2) }),
      ],
    });

    expect(servingRequirement(list, first!)).toEqual({ ...NOTHING, hypotheses: 1, questions: 3, answered: 2 });
    expect(wordsFor(servingRequirement(list, first!))).toEqual(["1 hypothesis", "1 question still open"]);
    expect(wordsFor({ ...NOTHING, questions: 3, answered: 3 })).toEqual(["3 questions answered"]);
    expect(wordsFor({ ...NOTHING, hypotheses: 2 })).toEqual(["2 hypotheses"]);
    expect(wordsFor(servingRequirement(list, "req_other"))).toEqual([]);
  });

  it("counts the investigations that work a requirement's questions, each once, and their TTP reports", () => {
    const [first] = requirementIds(1);
    const tied = hypothesis({ requirement_ids: requirementIds(1) });
    const both = worked({ ttp_reports: 2 });
    const list = planList({
      hypotheses: [tied],
      questions: [
        question({ hypothesis_id: tied.id, investigations: [both, worked({ ttp_reports: 3, status: "closed" })] }),
        question({ ...underRequirement(1), ...answered(), investigations: [both] }),
        question({ ...underRequirement(2), investigations: [worked({ ttp_reports: 9 })] }),
      ],
    });

    const serving = servingRequirement(list, first!);
    expect(serving).toMatchObject({ investigations: 2, reports: 5 });
    expect(wordsFor(serving)).toEqual(["1 hypothesis", "1 question still open", "2 investigations", "5 TTP reports"]);
    expect(wordsFor({ ...NOTHING, questions: 1, investigations: 1 })).toEqual([
      "1 question still open",
      "1 investigation",
    ]);
    expect(wordsFor({ ...NOTHING, questions: 1, investigations: 1, reports: 1 }).at(-1)).toBe("1 TTP report");
  });

  it("finds what is under a hypothesis: its questions, and the suggestions that would put one there", () => {
    const questions = [
      question({ hypothesis_id: "h1" }),
      question({ hypothesis_id: "h1", change: questionChange({ text: "Other words?" }) }),
      question({ hypothesis_id: "h1", state: "suggested" }),
      question({ hypothesis_id: "h2", change: questionChange({ hypothesis_id: "h1" }) }),
      question({ hypothesis_id: "h2" }),
      question(underRequirement(1)),
    ];

    expect(underHypothesis(questions, "h1")).toEqual({ current: 2, waiting: 2 });
    expect(underHypothesis(questions, "h2")).toEqual({ current: 2, waiting: 0 });
    expect(underHypothesis(questions, "h3")).toEqual({ current: 0, waiting: 0 });
  });
});

/** Questions in the order they are worked, each named by its level and a number: "h1", "m1"; "h1?" for one that is only
 * suggested, and "h1!" for one that is answered. */
function order(...names: string[]): PlanQuestion[] {
  const levels: Record<string, PlanLevel> = { h: "high", m: "medium", l: "low" };
  return names.map((id) =>
    question({
      id,
      level: levels[id.charAt(0)],
      state: id.endsWith("?") ? "suggested" : "current",
      ...(id.endsWith("!") && answered()),
    }),
  );
}

/** The questions as "id:level". */
const placed = (questions: readonly PlanQuestion[]) => questions.map((q) => `${q.id}:${q.level}`);

describe("The order a plan's questions are worked in", () => {
  it.each([
    { case: "past the one above it", id: "h2", to: "up", gives: ["h2:high", "h1:high", "m1:medium", "l1:low"] },
    { case: "past the one below it", id: "h1", to: "down", gives: ["h2:high", "h1:high", "m1:medium", "l1:low"] },
    { case: "up out of its priority", id: "m1", to: "up", gives: ["h1:high", "h2:high", "m1:high", "l1:low"] },
    { case: "down out of its priority", id: "h2", to: "down", gives: ["h1:high", "h2:medium", "m1:medium", "l1:low"] },
    { case: "no further than the top", id: "h1", to: "up", gives: ["h1:high", "h2:high", "m1:medium", "l1:low"] },
    { case: "no further than the bottom", id: "l1", to: "down", gives: ["h1:high", "h2:high", "m1:medium", "l1:low"] },
  ] as const)("moves a question $case", ({ id, to, gives }) => {
    const questions = order("h1", "h2", "m1", "l1");

    const moved = movedQuestions(questions, id, to);

    expect(placed(moved)).toEqual(gives);
    expect(canMove(questions, id, to)).toBe(placed(questions).join() !== gives.join());
  });

  it.each([
    { case: "to the top", id: "m3", to: "top", gives: ["h1:high", "m3:medium", "m1:medium", "m2:medium", "l1:low"] },
    {
      case: "to the bottom",
      id: "m1",
      to: "bottom",
      gives: ["h1:high", "m2:medium", "m3:medium", "m1:medium", "l1:low"],
    },
  ] as const)("moves one $case of its priority", ({ id, to, gives }) => {
    const questions = order("h1", "m1", "m2", "m3", "l1");

    expect(placed(movedQuestions(questions, id, to))).toEqual(gives);
    expect(canMove(questions, id, to)).toBe(true);
  });

  it("has nowhere to move one that is first, last or alone at its priority", () => {
    const questions = order("h1", "m1", "m2", "l1");

    expect(canMove(questions, "m1", "top")).toBe(false);
    expect(canMove(questions, "m2", "bottom")).toBe(false);
    for (const to of ["top", "bottom"] as const) expect(canMove(questions, "h1", to)).toBe(false);
    expect(placed(movedQuestions(questions, "m1", "top"))).toEqual(placed(questions));
  });

  it("passes over the answered ones, which are folded away and keep their places", () => {
    const questions = order("h1", "h2!", "h3!", "h4", "m1!", "m2");

    expect(placed(movedQuestions(questions, "h4", "up"))).toEqual(
      ["h4:high", "h2!:high", "h3!:high", "h1:high", "m1!:medium", "m2:medium"], // it and h1 trade places
    );
    expect(placed(movedQuestions(questions, "m2", "up"))).toEqual(
      ["h1:high", "h2!:high", "h3!:high", "h4:high", "m2:high", "m1!:medium"], // none is left before it at medium
    );
    expect(canMove(questions, "m2", "top")).toBe(false); // it is the first of those that show
    expect(canMove(questions, "h4", "top")).toBe(true);
    expect(placed(movedQuestions(questions, "h4", "top")).slice(0, 3)).toEqual(["h4:high", "h1:high", "h2!:high"]);
  });

  it("shows several moves one after another, as each is made", () => {
    const up = (questions: PlanQuestion[], id: string) => movedQuestions(questions, id, "up");

    const moved = ["l1", "l1", "l1", "m1", "l1"].reduce(up, order("h1", "h2!", "m1", "l1"));

    expect(placed(moved)).toEqual(["l1:high", "h2!:high", "h1:high", "m1:high"]);
  });

  it("moves one into a priority that has none", () => {
    expect(placed(movedQuestions(order("m1", "m2"), "m1", "up"))).toEqual(["m1:high", "m2:medium"]);
    expect(placed(movedQuestions(order("h1"), "h1", "down"))).toEqual(["h1:medium"]);
    expect(canMove(order("m1"), "m1", "up")).toBe(true);
    expect(canMove(order("m1"), "m1", "down")).toBe(true);
  });

  it("leaves out those suggested, which have no place yet", () => {
    const questions = order("h1", "m1", "h9?");

    expect(canMove(questions, "h9?", "down")).toBe(false);
    expect(placed(movedQuestions(questions, "h1", "down"))).toEqual(["h1:medium", "m1:medium", "h9?:high"]);
    expect(placed(movedQuestions(questions, "h9?", "down"))).toEqual(placed(questions));
    expect(placed(movedQuestions(questions, "gone", "down"))).toEqual(placed(questions));
  });
});

const FROM: QuestionDraft = { text: "Who signed in?", under: { kind: "hypothesis", id: "h1" }, level: "medium" };

describe("Editing a question", () => {
  it.each([
    { what: "its words", draft: { text: " Who signed in, and when? " }, sent: { text: "Who signed in, and when?" } },
    { what: "another hypothesis", draft: { under: { kind: "hypothesis", id: "h2" } }, sent: { hypothesis_id: "h2" } },
    { what: "a requirement", draft: { under: { kind: "requirement", id: "r1" } }, sent: { requirement_id: "r1" } },
    { what: "no more than its spaces", draft: { text: " Who signed in? " }, sent: {} },
    { what: "its priority, which has a route of its own", draft: { level: "high" }, sent: {} },
  ] as const)("sends only what changed: $what", ({ draft, sent }) => {
    expect(changedQuestion(FROM, { ...FROM, ...draft })).toEqual(sent);
  });

  it("starts from the question, with the reader's own waiting change made", () => {
    const q = question({ text: "Who?", hypothesis_id: "h1", level: "high" });

    expect(questionDraft(q, null)).toEqual({ text: "Who?", under: { kind: "hypothesis", id: "h1" }, level: "high" });
    expect(questionDraft(q, questionChange({ text: "Who else?" }))).toMatchObject({
      text: "Who else?",
      under: { kind: "hypothesis", id: "h1" },
    });
    expect(questionDraft(q, questionChange({ requirement_id: "r1" }))).toMatchObject({
      text: "Who?",
      under: { kind: "requirement", id: "r1" },
    });
    expect(questionDraft(question(underRequirement(2)), null).under).toEqual({
      kind: "requirement",
      id: requirementIds(2)[0],
    });
  });
});

describe("A suggested change, against the question as it is now", () => {
  const q = question({ text: "Who?", hypothesis_id: "h1" });

  it.each([
    { case: "other words", c: { text: "Who else?" }, shows: { text: "Who else?", under: null, nothing: false } },
    {
      case: "another hypothesis",
      c: { hypothesis_id: "h2" },
      shows: { text: null, under: { kind: "hypothesis", id: "h2" }, nothing: false },
    },
    {
      case: "a requirement",
      c: { requirement_id: "r1" },
      shows: { text: null, under: { kind: "requirement", id: "r1" }, nothing: false },
    },
    { case: "what it says already", c: { text: "Who?" }, shows: { text: null, under: null, nothing: true } },
    { case: "where it is already", c: { hypothesis_id: "h1" }, shows: { text: null, under: null, nothing: true } },
  ])("shows $case", ({ c, shows }) => {
    expect(questionChangeShown(q, questionChange(c))).toEqual(shows);
  });
});

describe("What a reader may do with a question", () => {
  const mara = { id: "usr_mara", decides: true, orders: true, links: false, starts: false };
  const ian = { ...mara, id: "usr_ian", links: true };
  const lead = { id: LEE.id!, decides: false, orders: true, links: true, starts: true };
  const hunter = { ...lead, orders: false };
  const open = question();
  const done = question(answered());
  const again = question(reopened());
  const changing = question({ change: questionChange() });
  const ownChange = question({ change: questionChange({ by: LEE }) });
  const mine = question({ state: "suggested", by: LEE });
  const theirs = question({ state: "suggested", by: ALICE });

  it.each([
    {
      who: "someone who decides",
      reader: mara,
      what: "an open one",
      q: open,
      may: "edit answer owner level move remove",
    },
    {
      who: "someone who decides",
      reader: mara,
      what: "an answered one",
      q: done,
      may: "edit answer reopen owner level remove",
    },
    {
      who: "someone who decides",
      reader: mara,
      what: "a reopened one",
      q: again,
      may: "edit answer owner level move remove",
    },
    {
      who: "someone who decides",
      reader: mara,
      what: "one a change waits on",
      q: changing,
      may: "edit answer owner level move remove",
    },
    {
      who: "the Intel cell",
      reader: ian,
      what: "an open one",
      q: open,
      may: "link edit answer owner level move remove",
    },
    { who: "the Intel cell", reader: ian, what: "a suggested one", q: theirs, may: "" },
    { who: "someone who decides", reader: mara, what: "a suggested one", q: theirs, may: "" },
    { who: "the team's lead", reader: lead, what: "an open one", q: open, may: "start link edit owner level move" },
    {
      who: "the team's lead",
      reader: lead,
      what: "an answered one",
      q: done,
      may: "start link edit reopen owner level",
    },
    {
      who: "the team's lead",
      reader: lead,
      what: "one a change waits on",
      q: changing,
      may: "start link owner level move",
    },
    { who: "the team's lead", reader: lead, what: "their own suggestion", q: mine, may: "edit" },
    { who: "a hunter", reader: hunter, what: "an open one", q: open, may: "start link edit" },
    { who: "a hunter", reader: hunter, what: "an answered one", q: done, may: "start link edit reopen" },
    { who: "a hunter", reader: hunter, what: "one someone else's change waits on", q: changing, may: "start link" },
    { who: "a hunter", reader: hunter, what: "one their own change waits on", q: ownChange, may: "start link edit" },
    { who: "a hunter", reader: hunter, what: "their own suggestion", q: mine, may: "edit" },
    { who: "a hunter", reader: hunter, what: "someone else's suggestion", q: theirs, may: "" },
  ])("$who, with $what: $may", ({ reader, q, may }) => {
    expect(questionActs(q, reader).join(" ")).toBe(may);
  });
});
