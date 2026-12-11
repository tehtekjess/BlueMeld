import { describe, expect, it } from "vitest";
import type { PlanList, PlanRequirement } from "@shared/types";
import listed from "../../test/fixtures/api/workspace-plan-requirements.json";
import {
  ALICE,
  answered,
  heaviestPlanList,
  hypothesis,
  LEE,
  planList,
  question,
  questionChange,
  reopened,
  requirementIds,
  underRequirement,
} from "../../test/planList";
import { inForce, isNarrowed, keeps, NO_FILTER, refined, waitingCount, type PlanFilter } from "./planFilter";

const requirements = listed.requirements as unknown as PlanRequirement[];
const [one = "", two = "", three = ""] = requirementIds(1, 2, 3);

/** The ids of what a filter keeps of a plan: its hypotheses, then its questions. */
function kept(list: PlanList, filter: Partial<PlanFilter>): { hypotheses: string; questions: string } {
  const { hypothesis: h, question: q } = keeps({ ...NO_FILTER, ...filter }, list, LEE.id!);
  const ids = (items: readonly { id: string }[]) => items.map((x) => x.id).join(" ");
  return { hypotheses: ids(list.hypotheses.filter(h)), questions: ids(list.questions.filter(q)) };
}

const mine = { owner: LEE };
const list = planList({
  hypotheses: [
    hypothesis({ id: "in", tactic: "initial-access", requirement_ids: [one, two] }),
    hypothesis({ id: "stays", tactic: "persistence", requirement_ids: [two] }),
    hypothesis({ id: "asked", tactic: "persistence" }), // every question under it is answered
    hypothesis({ id: "new", tactic: "impact" }), // nobody has asked anything of it
    hypothesis({ id: "wrong", tactic: "impact", verdict: "refuted" }), // nor of this one, which is settled
    hypothesis({ id: "idea", tactic: "impact", state: "suggested", requirement_ids: [one] }),
  ],
  questions: [
    question({ id: "q-open", hypothesis_id: "in", ...mine }),
    question({ id: "q-done", hypothesis_id: "in", ...answered(), ...mine }),
    question({ id: "q-again", hypothesis_id: "stays", ...reopened(), owner: ALICE }),
    question({ id: "q-old", hypothesis_id: "asked", ...answered() }),
    question({ id: "q-req", ...underRequirement(1), ...mine }),
    question({ id: "q-req-2", ...underRequirement(2) }),
    question({ id: "q-new", hypothesis_id: "stays", state: "suggested" }),
  ],
});

describe("What a filter keeps of a plan", () => {
  it("is everything, for none", () => {
    expect(kept(list, {})).toEqual({
      hypotheses: "in stays asked new wrong idea",
      questions: "q-open q-done q-again q-old q-req q-req-2 q-new",
    });
  });

  it.each([
    {
      case: "what is still open",
      filter: { open: true },
      hypotheses: "in stays new idea", // with an open question, or with none yet while it is tested
      questions: "q-open q-again q-req q-req-2 q-new",
    },
    { case: "the reader's own", filter: { mine: true }, hypotheses: "in", questions: "q-open q-done q-req" },
    {
      case: "the reader's own that are still open",
      filter: { open: true, mine: true },
      hypotheses: "in", // not those with no question yet: none of them is the reader's
      questions: "q-open q-req",
    },
    {
      case: "one tactic, and none of the questions straight under a requirement",
      filter: { tactic: "persistence" },
      hypotheses: "stays asked",
      questions: "q-again q-old q-new",
    },
    {
      case: "what would help answer a requirement: hypotheses, their questions, and those straight under it",
      filter: { requirements: [one] },
      hypotheses: "in idea",
      questions: "q-open q-done q-req",
    },
    {
      case: "what would help answer either of two",
      filter: { requirements: [one, two] },
      hypotheses: "in stays idea",
      questions: "q-open q-done q-again q-req q-req-2 q-new",
    },
    {
      case: "nothing, for one that nothing helps answer",
      filter: { requirements: [three] },
      hypotheses: "",
      questions: "",
    },
    {
      case: "what matches all of them",
      filter: { open: true, mine: true, requirements: [one], tactic: "initial-access" },
      hypotheses: "in",
      questions: "q-open",
    },
  ])("is $case", ({ filter, hypotheses, questions }) => {
    expect(kept(list, filter)).toEqual({ hypotheses, questions });
  });

  it("takes a question whose hypothesis the plan doesn't show as under none", () => {
    const lost = planList({ hypotheses: [], questions: [question({ id: "lost", hypothesis_id: "elsewhere" })] });

    expect(kept(lost, {}).questions).toBe("lost");
    expect(kept(lost, { tactic: "impact" }).questions).toBe("");
    expect(kept(lost, { requirements: [one] }).questions).toBe("");
  });

  it("takes a question where it is, not where a suggested change would move it", () => {
    const moving = question({ id: "moving", hypothesis_id: "in", change: questionChange({ hypothesis_id: "new" }) });
    const plan = planList({ hypotheses: list.hypotheses, questions: [moving] });

    expect(kept(plan, { tactic: "initial-access" }).questions).toBe("moving");
    expect(kept(plan, { tactic: "impact" }).questions).toBe("");
  });
});

describe("Narrowing a plan", () => {
  it.each([
    [NO_FILTER, false],
    [{ ...NO_FILTER, open: true }, true],
    [{ ...NO_FILTER, mine: true }, true],
    [{ ...NO_FILTER, tactic: "impact" }, true],
    [{ ...NO_FILTER, requirements: [one] }, true],
    [{ ...NO_FILTER, waiting: true }, true],
  ])("is on for %o: %s", (filter, on) => {
    expect(isNarrowed(filter)).toBe(on);
  });

  it("adds one filter to another, and shows what waits alone", () => {
    const open = refined(NO_FILTER, { open: true });
    const both = refined(open, { tactic: "impact" });
    expect(both).toEqual({ ...NO_FILTER, open: true, tactic: "impact" });

    const waiting = refined(both, { waiting: true });
    expect(waiting).toEqual({ ...NO_FILTER, waiting: true });
    expect(refined(waiting, { mine: true })).toEqual({ ...NO_FILTER, mine: true });
  });

  it("counts everything that waits for approval", () => {
    expect(waitingCount(heaviestPlanList())).toBe(20);
    expect(waitingCount(list)).toBe(2);
  });
});

describe("A filter an old link asks for", () => {
  const all: PlanFilter = { open: true, mine: true, tactic: "impact", requirements: [one, two], waiting: true };
  const now = { list, tactics: ["impact"], requirements, owns: true };

  it("is in force as far as the plan has what it names", () => {
    expect(inForce(all, now)).toEqual(all);
    expect(inForce({ ...all, tactic: "gone" }, now).tactic).toBeNull();
    expect(inForce({ ...all, requirements: ["req_gone", two] }, now).requirements).toEqual([two]);
    expect(inForce(all, { ...now, requirements: null }).requirements).toEqual([]); // they couldn't be loaded
  });

  it("is not for someone who can't own a question, nor for what waits when nothing does", () => {
    expect(inForce(all, { ...now, owns: false }).mine).toBe(false);
    const quiet = planList({ hypotheses: [hypothesis()], questions: [] });
    expect(inForce(all, { ...now, list: quiet }).waiting).toBe(false);
  });
});
