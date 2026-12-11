import { describe, expect, it } from "vitest";
import type { StepOutcome } from "@shared/types";
import { techAnswer, techQuestion, techSource, techStep } from "../../test/investigationPlan";
import { statusLook, techStatus } from "./techState";

/** A technical question whose queries came to these, on two sources. */
function withOutcomes(...outcomes: StepOutcome[]) {
  const steps = outcomes.map((outcome) => techStep({ outcome }));
  return techQuestion({ sources: [techSource({ steps: steps.slice(0, 1) }), techSource({ steps: steps.slice(1) })] });
}

describe("Where a technical question stands", () => {
  it.each<[string, StepOutcome[]]>([
    ["Open", []],
    ["Open", ["todo", "todo"]],
    ["In progress", ["running", "todo"]],
    ["In progress", ["todo", "cant"]],
    ["In progress", ["found", "cant"]],
    ["In progress", ["done"]],
    ["Blocked", ["cant"]],
    ["Blocked", ["cant", "cant"]],
  ])("is %s when its queries came to %j", (label, outcomes) => {
    expect(statusLook(techStatus(withOutcomes(...outcomes))).label).toBe(label);
  });

  it("is Open when it has nowhere to look, and Answered once it has an answer, whatever its queries came to", () => {
    expect(statusLook(techStatus(techQuestion({ sources: [] }))).label).toBe("Open");
    expect(statusLook(techStatus({ ...withOutcomes("cant"), ...techAnswer() })).label).toBe("Answered");
  });
});
