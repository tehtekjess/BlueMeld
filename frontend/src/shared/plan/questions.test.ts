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
  underHypothesis,
  type QuestionDraft,
} from "./questions";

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

    expect(servingRequirement(list, first!)).toEqual({ hypotheses: 1, questions: 3, answered: 2 });
    expect(servingWords(servingRequirement(list, first!))).toEqual(["1 hypothesis", "1 question still open"]);
    expect(servingWords({ hypotheses: 0, questions: 3, answered: 3 })).toEqual(["3 questions answered"]);
    expect(servingWords({ hypotheses: 2, questions: 0, answered: 0 })).toEqual(["2 hypotheses"]);
    expect(servingWords(servingRequirement(list, "req_other"))).toEqual([]);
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

/** Questions in the order they are worked, each named by its level and a number: "h1", "m1". */
function order(...names: string[]): PlanQuestion[] {
  const levels: Record<string, PlanLevel> = { h: "high", m: "medium", l: "low" };
  return names.map((id) =>
    question({ id, level: levels[id.charAt(0)], state: id.endsWith("?") ? "suggested" : "current" }),
  );
}

/** The questions as "id:level". */
const placed = (questions: readonly PlanQuestion[]) => questions.map((q) => `${q.id}:${q.level}`);

describe("The order a plan's questions are worked in", () => {
  it.each([
    { case: "past the one above it", id: "h2", by: -1, gives: ["h2:high", "h1:high", "m1:medium", "l1:low"] },
    { case: "past the one below it", id: "h1", by: 1, gives: ["h2:high", "h1:high", "m1:medium", "l1:low"] },
    { case: "up out of its priority", id: "m1", by: -1, gives: ["h1:high", "h2:high", "m1:high", "l1:low"] },
    { case: "down out of its priority", id: "h2", by: 1, gives: ["h1:high", "h2:medium", "m1:medium", "l1:low"] },
    { case: "no further than the top", id: "h1", by: -1, gives: ["h1:high", "h2:high", "m1:medium", "l1:low"] },
    { case: "no further than the bottom", id: "l1", by: 1, gives: ["h1:high", "h2:high", "m1:medium", "l1:low"] },
  ] as const)("moves a question $case", ({ id, by, gives }) => {
    const questions = order("h1", "h2", "m1", "l1");

    const moved = movedQuestions(questions, id, by);

    expect(placed(moved)).toEqual(gives);
    expect(canMove(questions, id, by)).toBe(placed(questions).join() !== gives.join());
  });

  it("moves one into a priority that has none", () => {
    expect(placed(movedQuestions(order("m1", "m2"), "m1", -1))).toEqual(["m1:high", "m2:medium"]);
    expect(placed(movedQuestions(order("h1"), "h1", 1))).toEqual(["h1:medium"]);
    expect(canMove(order("m1"), "m1", -1)).toBe(true);
    expect(canMove(order("m1"), "m1", 1)).toBe(true);
  });

  it("leaves out those suggested, which have no place yet", () => {
    const questions = order("h1", "m1", "h9?");

    expect(canMove(questions, "h9?", 1)).toBe(false);
    expect(placed(movedQuestions(questions, "h1", 1))).toEqual(["h1:medium", "m1:medium", "h9?:high"]);
    expect(placed(movedQuestions(questions, "h9?", 1))).toEqual(placed(questions));
    expect(placed(movedQuestions(questions, "gone", 1))).toEqual(placed(questions));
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
  const mara = { id: "usr_mara", decides: true, orders: true };
  const lead = { id: LEE.id!, decides: false, orders: true };
  const hunter = { id: LEE.id!, decides: false, orders: false };
  const open = question();
  const done = question(answered());
  const again = question(reopened());
  const changing = question({ change: questionChange() });
  const ownChange = question({ change: questionChange({ by: LEE }) });
  const mine = question({ state: "suggested", by: LEE });
  const theirs = question({ state: "suggested", by: ALICE });

  it.each([
    { who: "someone who decides", reader: mara, what: "an open one", q: open, may: "edit answer owner level remove" },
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
      may: "edit answer owner level remove",
    },
    {
      who: "someone who decides",
      reader: mara,
      what: "one a change waits on",
      q: changing,
      may: "edit answer owner level remove",
    },
    { who: "someone who decides", reader: mara, what: "a suggested one", q: theirs, may: "" },
    { who: "the team's lead", reader: lead, what: "an open one", q: open, may: "edit owner level" },
    { who: "the team's lead", reader: lead, what: "an answered one", q: done, may: "edit reopen owner level" },
    { who: "the team's lead", reader: lead, what: "one a change waits on", q: changing, may: "owner level" },
    { who: "the team's lead", reader: lead, what: "their own suggestion", q: mine, may: "edit" },
    { who: "a hunter", reader: hunter, what: "an open one", q: open, may: "edit" },
    { who: "a hunter", reader: hunter, what: "an answered one", q: done, may: "edit reopen" },
    { who: "a hunter", reader: hunter, what: "one someone else's change waits on", q: changing, may: "" },
    { who: "a hunter", reader: hunter, what: "one their own change waits on", q: ownChange, may: "edit" },
    { who: "a hunter", reader: hunter, what: "their own suggestion", q: mine, may: "edit" },
    { who: "a hunter", reader: hunter, what: "someone else's suggestion", q: theirs, may: "" },
  ])("$who, with $what: $may", ({ reader, q, may }) => {
    expect(questionActs(q, reader).join(" ")).toBe(may);
  });
});
