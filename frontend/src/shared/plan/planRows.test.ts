import { describe, expect, it } from "vitest";
import type { PlanRequirements } from "@shared/types";
import { hypothesis, planList, question, requirementIds, underRequirement } from "../../test/planList";
import recorded from "../../test/fixtures/api/workspace-plan-requirements.json";
import { tacticGroups } from "./hypotheses";
import { placeOf, underName, type Named } from "./planRows";

const { requirements } = recorded as unknown as PlanRequirements;
const h = hypothesis({ id: "h", tactic: "initial-access", text: "The actor phished its way in" });
const list = planList({ hypotheses: [h] });
const named: Named = { list, groups: tacticGroups(list), requirements };
const fourth = requirements[3]!;

describe("What a question sits under, in words", () => {
  it.each([
    {
      case: "a hypothesis, under its tactic",
      q: question({ hypothesis_id: "h" }),
      place: { head: "Initial access", text: h.text, closed: false },
    },
    {
      case: "a requirement, by its place on the list",
      q: question(underRequirement(4)),
      place: { head: "Requirement 4", text: fourth.text, closed: false },
    },
    {
      case: "a requirement that has closed",
      q: question(underRequirement(4, false)),
      place: { head: "Requirement closed", text: fourth.text, closed: true },
    },
    { case: "a hypothesis the list doesn't have", q: question({ hypothesis_id: "gone" }), place: null },
  ])("is $case", ({ q, place }) => {
    expect(placeOf(q, named)).toEqual(place);
  });

  it("is a requirement without its place, when the list couldn't be loaded", () => {
    expect(placeOf(question(underRequirement(4)), { ...named, requirements: null })).toMatchObject({
      head: "Requirement",
      text: fourth.text,
    });
  });

  it.each([
    { under: { kind: "hypothesis", id: "h" }, says: h.text },
    { under: { kind: "hypothesis", id: "gone" }, says: "A hypothesis no longer on the plan" },
    { under: { kind: "requirement", id: requirementIds(2)[0]! }, says: "Requirement 2" },
    { under: { kind: "requirement", id: "gone" }, says: "Requirement" },
  ] as const)("is called '$says' in a suggested change", ({ under, says }) => {
    expect(underName(under, named)).toBe(says);
  });
});
