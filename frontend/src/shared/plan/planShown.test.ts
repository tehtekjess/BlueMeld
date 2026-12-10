import { describe, expect, it } from "vitest";
import type { PlanList } from "@shared/types";
import {
  answered,
  change,
  emptyPlanList,
  heaviestPlanList,
  hypothesis,
  planList,
  question,
  questionChange,
  underRequirement,
} from "../../test/planList";
import { tacticGroups } from "./hypotheses";
import { countsLine, isLong, shownOf, waitingCount, type Narrowed, type PlanView } from "./planShown";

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

/** What shows: each tactic's hypotheses, each with its questions; then the questions under no hypothesis. */
function shown(l: PlanList, narrowed: Narrowed): string[] {
  const s = shownOf(l, tacticGroups(l), narrowed);
  const hypotheses = s.groups.flatMap((g) =>
    g.hypotheses.map((h) => [h.id, ...(s.under.get(h.id) ?? []).map((q) => q.id)].join(" ")),
  );
  return [...hypotheses, ...s.loose.map((q) => `- ${q.id}`)];
}

describe("What the plan's list shows", () => {
  it("is all of it, at first, the questions in the order they are worked", () => {
    expect(shown(list, null)).toEqual(["in q-in q-idea", "stays q-stays q-stays-2", "changing", "idea", "- q-req"]);
    const all = shownOf(list, tacticGroups(list), null);
    expect(all.narrowed).toBeNull();
    expect(all.questions).toEqual(list.questions);
  });

  it("is one tactic alone once it is chosen, with the questions under its hypotheses", () => {
    expect(shown(list, { tactic: "persistence" })).toEqual(["stays q-stays q-stays-2", "changing"]);
    expect(shown(list, { tactic: "discovery" })).toEqual([]); // nothing under it, and it still shows
    const s = shownOf(list, tacticGroups(list), { tactic: "persistence" });
    expect(s.narrowed).toEqual({ tactic: "persistence", label: "Persistence" });
    expect(s.questions.map((q) => q.id)).toEqual(["q-stays", "q-stays-2"]);
  });

  it("is what waits, a question that does under its hypothesis, which needn't wait too", () => {
    expect(shown(list, "waiting")).toEqual(["in q-idea", "stays q-stays", "changing", "idea"]);
  });

  it("is a question that waits under a requirement too", () => {
    const l = planList({
      hypotheses: [inn],
      questions: [question({ id: "w", state: "suggested", ...underRequirement(1) })],
    });

    expect(shown(l, "waiting")).toEqual(["- w"]);
  });

  it("is all of it again once nothing is left of what it was narrowed to", () => {
    const quiet = planList({ hypotheses: [inn], questions: [question({ id: "q", hypothesis_id: "in" })] });

    expect(shown(quiet, "waiting")).toEqual(["in q"]);
    expect(shownOf(quiet, tacticGroups(quiet), "waiting").narrowed).toBeNull();
    expect(shownOf(quiet, tacticGroups(quiet), { tactic: "gone" }).narrowed).toBeNull();
  });

  it("is still a question whose hypothesis the list doesn't have", () => {
    const l = planList({ hypotheses: [inn], questions: [question({ id: "lost", hypothesis_id: "elsewhere" })] });

    expect(shown(l, null)).toEqual(["in", "- lost"]);
  });

  it("has every hypothesis and every question once, on the heaviest plan", () => {
    const l = heaviestPlanList();
    const s = shownOf(l, tacticGroups(l), null);

    expect(s.groups.flatMap((g) => g.hypotheses)).toHaveLength(105);
    expect([...s.under.values()].flat().length + s.loose.length).toBe(305);
    expect(waitingCount(l)).toBe(20);
  });
});

describe("The line beside the list's heading", () => {
  const line = (l: PlanList, narrowed: Narrowed, view: PlanView) =>
    countsLine(l, shownOf(l, tacticGroups(l), narrowed), view);

  it.each([
    { case: "all of it by tactic", narrowed: null, view: "tactic", says: "3 hypotheses · 1 of 4 questions answered" },
    { case: "all of it by priority", narrowed: null, view: "priority", says: "1 of 4 questions answered" },
    {
      case: "one tactic",
      narrowed: { tactic: "persistence" },
      view: "tactic",
      says: "2 of 3 hypotheses · 2 of 4 questions",
    },
    { case: "one tactic by priority", narrowed: { tactic: "persistence" }, view: "priority", says: "2 of 4 questions" },
    { case: "what waits", narrowed: "waiting", view: "tactic", says: "3 of 3 hypotheses · 1 of 4 questions" },
  ] as const)("counts $case, leaving out what is only suggested", ({ narrowed, view, says }) => {
    expect(line(list, narrowed, view)).toBe(says);
  });

  it("says nothing of what there is none of", () => {
    expect(line(emptyPlanList(), null, "tactic")).toBe("");
    expect(line(planList({ hypotheses: [inn] }), null, "tactic")).toBe("1 hypothesis");
    expect(line(planList({ hypotheses: [], questions: [question(underRequirement(1))] }), null, "tactic")).toBe(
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
