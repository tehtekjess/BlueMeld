// What the coach's answers on a plan show for an item they cite by id (SPEC 5): its own words, a requirement with its
// place on the list, never an id or a number the plan doesn't show.
import { describe, expect, it } from "vitest";
import type { PlanKnown, PlanList, PlanRequirement } from "@shared/types";
import list from "../../test/fixtures/api/workspace-plan-list.json";
import top from "../../test/fixtures/api/workspace-plan.json";
import requirements from "../../test/fixtures/api/workspace-plan-requirements.json";
import { nth } from "../../test/render";
import { citedWords } from "./coachCited";

const plan = list as unknown as PlanList;
const words = citedWords({
  list: plan,
  known: [...top.facts, ...top.assumptions] as unknown as PlanKnown[],
  requirements: requirements.requirements as unknown as PlanRequirement[],
});

describe("citedWords", () => {
  it("shows a hypothesis, a question and a fact by their own words", () => {
    const h = nth(plan.hypotheses, 0);
    const q = nth(plan.questions, 1); // each under 80 characters
    const fact = nth(top.facts, 2);

    expect(words("phy", h.id).text).toBe(`“${h.text}”`);
    expect(words("pqn", q.id)).toEqual({ text: `“${q.text}”`, title: q.text });
    expect(words("pkn", fact.id).text).toBe(`“${fact.text}”`);
  });

  it("shows a requirement by its place on the list and its words", () => {
    const r = nth(requirements.requirements, 1);
    expect(words("req", r.id).text).toBe(`R2 “${r.text}”`);
  });

  it("cuts long words, and keeps all of them in the tooltip", () => {
    const long = "A hypothesis that runs on ".repeat(6).trim();
    const shown = citedWords({
      list: { ...plan, hypotheses: [{ ...nth(plan.hypotheses, 0), text: long }] },
      known: [],
      requirements: [],
    })("phy", nth(plan.hypotheses, 0).id);

    expect(shown.text).toBe(`“${long.slice(0, 79)}…”`);
    expect(shown.title).toBe(long);
  });

  it("says what an item was once it has left the plan, and what one the panel doesn't load is", () => {
    expect(words("pqn", "pqn_01GONE0000000000000000000")).toEqual({
      text: "a question no longer on the plan",
      title: "pqn_01GONE0000000000000000000",
    });
    expect(words("prw", "prw_01ANY00000000000000000000").text).toBe("a technical question on the plan");
  });
});
