import { describe, expect, it } from "vitest";
import type { FormField, Gap, LiveGap, TTPReport } from "@shared/types";
import recorded from "../../../test/fixtures/api/ttp-report.json";
// shared with the backend (backend/tests/core_item_vectors.json, a byte-identical copy of CORE_ITEMS)
import coreItems from "./core_item_vectors.json";
import { firstOpenStep, neighbours, openGapsByStep, shownStep, stepOfGap, stepsOf, type StepKey } from "./steps";

const recordedTtp = recorded as unknown as TTPReport;
const fields = recordedTtp.fields;
const field = (key: string): FormField => fields.find((f) => f.key === key)!;

function gap(code: string, target: string | null, o: Partial<LiveGap> = {}): LiveGap {
  return {
    id: null,
    code,
    text: code,
    blocking: true,
    source: "template",
    target_type: target === null ? null : "field",
    target_id: target,
    waived: false,
    waiver_reason: null,
    ...o,
  };
}

function withGaps(gaps: LiveGap[], stored: Gap[] = []): TTPReport {
  return { ...recordedTtp, gaps, stored_gaps: stored };
}

describe("the steps of a TTP report", () => {
  it("has all seven steps when the template asks for a choice", () => {
    expect(field("password_protected").kind).toBe("enum");

    expect(stepsOf(recordedTtp)).toEqual(["technique", "what", "where", "proof", "details", "who", "check"]);
  });

  it("skips Details when the template has no text, choice or number field", () => {
    const t = { fields: fields.filter((f) => f.kind !== "enum") };

    expect(stepsOf(t)).toEqual(["technique", "what", "where", "proof", "who", "check"]);
  });

  it.each([
    ["number", "details"],
    ["text", "details"],
    ["system", "where"],
    ["observable", "proof"],
    ["evidence", "proof"],
    ["event", "proof"],
    ["support", "proof"],
  ] as const)("puts a %s field's gap in %s", (kind, step) => {
    const f = { key: "x", kind };

    expect(stepOfGap(gap("field:x", "x"), [f])).toBe(step);
  });

  it.each([
    ["core_technique", "attack_id", "technique"],
    ["core_tactic", "tactic", "technique"],
    ["core_first_seen", "first_seen", "what"],
    ["core_behavior", "behavior", "what"],
    ["core_actor", "threat_actor_id", "who"],
    ["core_confidence", "confidence", "who"],
  ] as const)("puts the core gap %s in its step", (code, target, step) => {
    expect(stepOfGap(gap(code, target), fields)).toBe(step);
  });

  // A core item the backend adds or renames would otherwise fall to the last step unnoticed. None belongs there
  // today; one that did would be mapped to "check" in CORE_STEP and named here.
  it.each(coreItems.items)("gives the backend's core item $code a step before the last", ({ code, field: target }) => {
    expect(stepOfGap(gap(code, target), fields)).not.toBe("check");
  });

  it("puts a one-of group's gap with its first field", () => {
    expect(stepOfGap(gap("group:endpoint", "target"), fields)).toBe("where");
  });

  it("reads a core gap by its code, not a template field with the same key (edge)", () => {
    const confusing = [{ key: "confidence", kind: "system" as const }];

    expect(stepOfGap(gap("core_confidence", "confidence"), confusing)).toBe("who");
    expect(stepOfGap(gap("field:confidence", "confidence"), confusing)).toBe("where");
  });

  it.each([
    ["a gap on no field", gap("version:tlp", null)],
    ["a field the template no longer has", gap("field:gone", "gone")],
    ["an unknown core item", gap("core_new", "new_thing")],
    ["a gap on something other than a field", gap("coach:1", "card_1", { target_type: "card" })],
  ])("leaves %s to the last step", (_what, g) => {
    expect(stepOfGap(g, fields)).toBe("check");
  });
});

describe("the open gaps of each step", () => {
  it("counts the blocking gaps of each step", () => {
    const t = withGaps([
      gap("core_behavior", "behavior"),
      gap("core_actor", "threat_actor_id"),
      gap("core_confidence", "confidence"),
      gap("field:tool", "tool"),
    ]);

    expect(openGapsByStep(t)).toEqual({ technique: 0, what: 1, where: 0, proof: 1, details: 0, who: 2, check: 0 });
  });

  it("leaves out recommended and waived gaps", () => {
    const waived = gap("field:archive", "archive");
    const t = withGaps(
      [gap("field:source", "source", { blocking: false }), waived],
      [{ ...waived, id: "gap_1", open: true, waivable: true, waived: true, waiver_reason: "n/a" } as Gap],
    );

    expect(Object.values(openGapsByStep(t)).every((n) => n === 0)).toBe(true);
  });

  it("counts a stored gap the template no longer computes", () => {
    const stored = { ...gap("field:archive", "archive"), id: "gap_1", open: true, waivable: true } as Gap;

    expect(openGapsByStep(withGaps([], [stored])).proof).toBe(1);
  });
});

describe("where the steps open", () => {
  it("opens at the first step with an open gap", () => {
    const t = withGaps([gap("core_confidence", "confidence"), gap("field:target", "target")]);

    expect(firstOpenStep(t)).toBe("where");
  });

  it("opens at the first step when nothing blocks", () => {
    expect(firstOpenStep(withGaps([gap("field:source", "source", { blocking: false })]))).toBe("technique");
  });
});

describe("moving between steps", () => {
  const all: StepKey[] = ["technique", "what", "where", "proof", "details", "who", "check"];
  const noDetails = all.filter((s) => s !== "details");

  it("shows the next step a report has in place of one it lost", () => {
    expect(shownStep("details", noDetails)).toBe("who");
    expect(shownStep("proof", noDetails)).toBe("proof");
  });

  it.each([
    ["technique", null, "what"],
    ["proof", "where", "details"],
    ["check", "who", null],
  ] as const)("goes back and on from %s", (step, prev, next) => {
    expect(neighbours(step, all)).toEqual({ prev, next });
  });

  it("goes around a skipped step", () => {
    expect(neighbours("proof", noDetails)).toEqual({ prev: "where", next: "who" });
  });
});
