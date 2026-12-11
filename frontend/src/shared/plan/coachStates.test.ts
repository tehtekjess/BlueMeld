// What the coach panel says of the coach's state (SPEC 5): why a request can't be asked now, why a review has its
// checks alone, and which runs it shows where.
import { describe, expect, it } from "vitest";
import type { PlanCoach, PlanCoachRun } from "@shared/types";
import { coachBlocks, reviewNote, runsOf, usedUp } from "./coachStates";

const run = (changes: Partial<PlanCoachRun> = {}): PlanCoachRun => ({
  id: 1,
  kind: "review",
  question: null,
  status: "ok",
  asked_at: "2026-12-11T10:00:00Z",
  checks: [],
  observations: [],
  reading: null,
  answer: null,
  model: null,
  error: null,
  ...changes,
});

const coach = (changes: Partial<PlanCoach> = {}): PlanCoach => ({
  mode: "guided",
  model_available: true,
  source: "model",
  paused: false,
  busy: null,
  allowance: { per_hour: 10, used_hour: 0, per_day: 50, used_day: 0 },
  runs: [],
  ...changes,
});

describe("usedUp", () => {
  it.each([
    [{ per_hour: 10, used_hour: 9, per_day: 50, used_day: 9 }, null],
    [{ per_hour: 10, used_hour: 10, per_day: 50, used_day: 10 }, "hour"],
    [{ per_hour: 10, used_hour: 10, per_day: 10, used_day: 10 }, "hour"],
    [{ per_hour: 10, used_hour: 3, per_day: 50, used_day: 50 }, "day"],
    [{ per_hour: 0, used_hour: 99, per_day: 0, used_day: 999 }, null],
  ] as const)(
    "finds the allowance used up, the hour's first, and none where the limit is 0 (%#)",
    (allowance, window) => {
      expect(usedUp(allowance)).toBe(window);
    },
  );
});

describe("coachBlocks", () => {
  it("lets both be asked while a model may answer and nothing holds the person", () => {
    expect(coachBlocks(coach(), "Fusion cell")).toEqual({ review: null, ask: null });
  });

  it("names who paused the coach, for both", () => {
    const paused = "The coach is paused by the Fusion cell.";
    expect(coachBlocks(coach({ paused: true }), "Fusion cell")).toEqual({ review: paused, ask: paused });
  });

  it("holds both while the person's last question is being answered", () => {
    const busy = { investigation_id: "inv_1", since: "2026-12-11T10:00:00Z", until: "2026-12-11T10:03:00Z" };
    const held = "The coach is still answering your last question.";
    expect(coachBlocks(coach({ busy }), "Intel cell")).toEqual({ review: held, ask: held });
  });

  it("lets a review be asked with no model, and says why a question can't", () => {
    expect(coachBlocks(coach({ model_available: false }), "Intel cell")).toEqual({
      review: null,
      ask: "Asking needs a model, and none is available under this organization's model policy.",
    });
    expect(coachBlocks(coach({ model_available: false, source: "bank" }), "Intel cell").ask).toBe(
      "You chose the question bank for your coach, and asking about the plan needs a model.",
    );
  });
});

describe("reviewNote", () => {
  it.each([
    [
      "offline",
      "model",
      "No model is available under this organization's model policy, so this review has the checks alone.",
    ],
    ["offline", "bank", "You chose the question bank for your coach, so this review has the checks alone."],
    ["limited", "model", "You had used your model allowance, so this review has the checks alone."],
    ["ok", "model", null],
    ["redacted", "model", null],
    ["queued", "model", null],
  ] as const)("words a review that ended %s for someone whose coach answers from the %s", (status, source, note) => {
    expect(reviewNote(run({ status }), coach({ source }))).toBe(note);
  });

  it("gives the server's sentence for a review that failed or was dropped", () => {
    expect(reviewNote(run({ status: "error", error: "The model could not review the plan" }), coach())).toBe(
      "The model could not review the plan",
    );
  });
});

describe("runsOf", () => {
  it("takes the latest review, and the questions oldest first", () => {
    const runs = [run({ id: 5, kind: "ask" }), run({ id: 4 }), run({ id: 3, kind: "ask" }), run({ id: 2 })];
    const { review, asked } = runsOf(coach({ runs }));
    expect(review?.id).toBe(4);
    expect(asked.map((r) => r.id)).toEqual([3, 5]);
  });
});
