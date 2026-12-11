import { describe, expect, it } from "vitest";
import type { PlanList } from "@shared/types";
import {
  answered,
  change,
  emptyPlanList,
  heaviestPlanList,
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
import { tacticGroups } from "./hypotheses";
import { NO_FILTER, waitingCount, type PlanFilter } from "./planFilter";
import { countsLine, isBlank, isLong, shownOf, type PlanView } from "./planShown";

const inn = hypothesis({ id: "in", tactic: "initial-access" });
const stays = hypothesis({ id: "stays", tactic: "persistence" });
const changing = hypothesis({ id: "changing", tactic: "persistence", change: change({ text: "x" }) });
const idea = hypothesis({ id: "idea", tactic: "impact", state: "suggested" });
const list = planList({
  hypotheses: [inn, stays, changing, idea],
  questions: [
    question({ id: "q-in", hypothesis_id: "in", ...answered() }),
    question({ id: "q-stays", hypothesis_id: "stays", change: questionChange({ text: "x" }) }),
    question({ id: "q-stays-2", hypothesis_id: "stays" }),
    question({ id: "q-req", ...underRequirement(1) }),
    question({ id: "q-idea", hypothesis_id: "in", state: "suggested" }),
  ],
});

/** What the list shows narrowed to this, or all of it. */
const showing = (l: PlanList, filter: Partial<PlanFilter> = {}) =>
  shownOf(l, tacticGroups(l), { filter: { ...NO_FILTER, ...filter }, readerId: LEE.id! });

/** What shows: each tactic's hypotheses, each with its questions; then the questions under no hypothesis. */
function shown(l: PlanList, filter: Partial<PlanFilter> = {}): string[] {
  const s = showing(l, filter);
  const hypotheses = s.groups.flatMap((g) =>
    g.hypotheses.map((h) => [h.id, ...(s.under.get(h.id) ?? []).map((q) => q.id)].join(" ")),
  );
  return [...hypotheses, ...s.loose.map((q) => `- ${q.id}`)];
}

describe("What the plan's list shows", () => {
  it("is all of it, at first, the questions in the order they are worked", () => {
    expect(shown(list)).toEqual(["in q-in q-idea", "stays q-stays q-stays-2", "changing", "idea", "- q-req"]);
    const all = showing(list);
    expect(all.narrowed).toBeNull();
    expect(all.questions).toEqual(list.questions);
  });

  it("is one tactic alone once it is chosen, with the questions under its hypotheses", () => {
    expect(shown(list, { tactic: "persistence" })).toEqual(["stays q-stays q-stays-2", "changing"]);
    expect(shown(list, { tactic: "discovery" })).toEqual([]); // nothing under it, and it still shows
    const s = showing(list, { tactic: "persistence" });
    expect(s.narrowed).toEqual({ ...NO_FILTER, tactic: "persistence" });
    expect(s.questions.map((q) => q.id)).toEqual(["q-stays", "q-stays-2"]);
  });

  it("is the tactic chosen when it has no hypothesis at all, and not when none of them matches", () => {
    const blank = showing(list, { tactic: "discovery", open: true });
    expect(blank.groups.map((g) => g.id)).toEqual(["discovery"]);
    expect([isBlank(blank, "tactic"), isBlank(blank, "priority")]).toEqual([false, true]);

    const none = showing(list, { tactic: "initial-access", mine: true });
    expect([isBlank(none, "tactic"), isBlank(none, "priority")]).toEqual([true, true]);
    expect(isBlank(showing(list, { requirements: requirementIds(1) }), "tactic")).toBe(false); // a question does
  });

  it("counts a tactic whole, whatever is narrowed to: what is left out is still on the plan", () => {
    const [g] = showing(list, { tactic: "initial-access", open: true }).groups;

    expect(g).toMatchObject({ id: "initial-access", questions: 1, answered: 1 });
  });

  it("is what waits, a question that does under its hypothesis, which needn't wait too", () => {
    expect(shown(list, { waiting: true })).toEqual(["in q-idea", "stays q-stays", "changing", "idea"]);
  });

  it("is a question that waits under a requirement too", () => {
    const l = planList({
      hypotheses: [inn],
      questions: [question({ id: "w", state: "suggested", ...underRequirement(1) })],
    });

    expect(shown(l, { waiting: true })).toEqual(["- w"]);
  });

  it("is still a question whose hypothesis the list doesn't have", () => {
    const l = planList({ hypotheses: [inn], questions: [question({ id: "lost", hypothesis_id: "elsewhere" })] });

    expect(shown(l)).toEqual(["in", "- lost"]);
  });

  it("has every hypothesis and every question once, on the heaviest plan", () => {
    const l = heaviestPlanList();
    const s = showing(l);

    expect(s.groups.flatMap((g) => g.hypotheses)).toHaveLength(105);
    expect([...s.under.values()].flat().length + s.loose.length).toBe(305);
    expect(waitingCount(l)).toBe(20);
  });
});

describe("The line beside the list's heading", () => {
  const line = (l: PlanList, filter: Partial<PlanFilter>, view: PlanView) => countsLine(l, showing(l, filter), view);

  it.each([
    { case: "all of it by tactic", filter: {}, view: "tactic", says: "3 hypotheses · 1 of 4 questions answered" },
    { case: "all of it by priority", filter: {}, view: "priority", says: "1 of 4 questions answered" },
    {
      case: "one tactic",
      filter: { tactic: "persistence" },
      view: "tactic",
      says: "2 of 3 hypotheses · 2 of 4 questions shown",
    },
    {
      case: "one tactic by priority",
      filter: { tactic: "persistence" },
      view: "priority",
      says: "2 of 4 questions shown",
    },
    { case: "what is still open", filter: { open: true }, view: "priority", says: "3 of 4 questions shown" },
    { case: "what waits", filter: { waiting: true }, view: "tactic", says: "4 waiting for approval" },
  ] as const)("counts $case, leaving out what is only suggested", ({ filter, view, says }) => {
    expect(line(list, filter, view)).toBe(says);
  });

  it("counts the questions that an open investigation works, but for one reopened, until the list is narrowed", () => {
    const open = { hypothesis_id: "in", investigations: [worked({ status: "open" })] };
    const l = planList({
      hypotheses: [inn],
      questions: [
        question(open),
        question({ ...open, investigations: [worked({ status: "closed" })] }),
        question({ ...open, ...reopened() }),
        question({ ...open, state: "suggested" }),
      ],
    });

    expect(line(l, {}, "priority")).toBe("0 of 3 questions answered · 1 in progress");
    expect(line(l, { open: true }, "priority")).toBe("3 of 3 questions shown");
  });

  it("says nothing of what there is none of", () => {
    expect(line(emptyPlanList(), {}, "tactic")).toBe("");
    expect(line(planList({ hypotheses: [inn] }), {}, "tactic")).toBe("1 hypothesis");
    expect(line(planList({ hypotheses: [], questions: [question(underRequirement(1))] }), {}, "tactic")).toBe(
      "0 of 1 question answered",
    );
  });
});

describe("A plan too long to read open", () => {
  const many = (n: number) => Array.from({ length: n }, () => hypothesis());
  const asks = (n: number) => Array.from({ length: n }, () => question());

  it.each([
    { hypotheses: 30, questions: 40, long: false },
    { hypotheses: 31, questions: 0, long: true },
    { hypotheses: 0, questions: 41, long: true },
  ])("has $hypotheses hypotheses and $questions questions: $long", ({ hypotheses, questions, long }) => {
    expect(isLong(planList({ hypotheses: many(hypotheses), questions: asks(questions) }))).toBe(long);
  });
});
