// What the coach panel says of the coach's state (SPEC 5): why a request can't be asked now, why a run has no answer
// from a model (from what it recorded, with what to do now), and which runs it shows where.
import { describe, expect, it } from "vitest";
import type { PlanCoach, PlanCoachRun } from "@shared/types";
import { busyReason, coachBlocks, runNote, runsOf, usedUp, type CoachNow } from "./coachStates";

const NAMES = { intel: "Fusion cell", investigation: "hunt" };
const SINCE = "2026-12-11T10:00:00Z";

const run = (changes: Partial<PlanCoachRun> = {}): PlanCoachRun => ({
  id: 1,
  kind: "review",
  question: null,
  status: "ok",
  asked_at: SINCE,
  checks: [],
  alone: null,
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

const BUSY = { investigation_id: null, since: SINCE, until: "2026-12-11T10:03:00Z" };
/** The coach as the panel reads it: still answering the person when it holds them (`waits`). */
const now = (changes: Partial<PlanCoach> = {}, more: Partial<CoachNow> = {}): CoachNow => {
  const c = coach(changes);
  return { coach: c, waits: c.busy !== null, readFailed: false, ...more };
};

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

describe("busyReason", () => {
  it.each([
    [
      "a question on a board",
      { ...BUSY, investigation_id: "inv_1" },
      [],
      "The coach is still answering your question on a board.",
    ],
    ["this review", BUSY, [run({ status: "queued" })], "The coach is still reading the plan for your review."],
    [
      "a question here",
      BUSY,
      [run({ kind: "ask", status: "queued" })],
      "The coach is still answering your question below.",
    ],
    ["another team's plan", BUSY, [], "The coach is still answering your question on another team's plan."],
  ] as const)("names what the coach is still answering: %s", (_, busy, runs, reason) => {
    expect(busyReason(now({ busy, runs: [...runs] }))).toBe(reason);
  });

  it("holds nobody once the coach can't be read, or its time is up (regression: a failed read held them for good)", () => {
    expect(busyReason(now({ busy: BUSY }, { waits: false }))).toBeNull();
  });
});

describe("coachBlocks", () => {
  it("lets both be asked while a model may answer and nothing holds the person", () => {
    expect(coachBlocks(now(), NAMES)).toEqual({ review: null, ask: null });
  });

  it("says who paused the coach and who resumes it, for the review, and when the person can ask again", () => {
    expect(coachBlocks(now({ paused: true }), NAMES)).toEqual({
      review: {
        text: "The coach is paused by the Fusion cell. It reviews and answers again once the Fusion cell resumes it.",
        lasting: true,
      },
      ask: { text: "You can ask again once the Fusion cell resumes the coach.", lasting: true },
    });
  });

  it("holds both, for a while, while the coach is still answering the person, naming what it answers", () => {
    const held = { text: "The coach is still answering your question on a board.", lasting: false };
    expect(coachBlocks(now({ busy: { ...BUSY, investigation_id: "inv_1" } }), NAMES)).toEqual({
      review: held,
      ask: held,
    });
  });

  it.each([
    [
      { model_available: false },
      "Asking needs a model, and none is available under this organization's model policy. An administrator sets the policy.",
    ],
    [
      { model_available: false, source: "bank" as const },
      "Asking needs a model, and you chose the question bank for your coach. To change it back, choose Model under “Coach answers from” on any hunt.",
    ],
    [
      { allowance: { per_hour: 10, used_hour: 10, per_day: 50, used_day: 10 } },
      "You have used your model allowance for this hour, so ask again later: it comes back within the hour.",
    ],
    [
      { allowance: { per_hour: 0, used_hour: 12, per_day: 50, used_day: 50 } },
      "You have used your model allowance for the last 24 hours, so ask again later: it comes back within a day.",
    ],
  ])("lets a review be asked, and says why a question can't and what to do (%#)", (state, reason) => {
    expect(coachBlocks(now(state), NAMES)).toEqual({ review: null, ask: { text: reason, lasting: true } });
  });
});

describe("runNote", () => {
  const review = (alone: PlanCoachRun["alone"], status: PlanCoachRun["status"] = "offline") => run({ status, alone });

  it.each([
    [
      "the question bank, still chosen",
      review("bank"),
      { source: "bank" as const, model_available: false },
      "You chose the question bank for your coach, so this review has the checks alone. To change it back, choose Model under “Coach answers from” on any hunt, then review again.",
    ],
    [
      "the question bank, since changed back",
      review("bank"),
      {},
      "You had chosen the question bank when you asked, so this review has the checks alone. Review again for the coach's observations.",
    ],
    [
      "no model, still none",
      review("no_model"),
      { model_available: false },
      "No model is available under this organization's model policy, so this review has the checks alone. An administrator sets the policy.",
    ],
    [
      "the hour's allowance, still used up",
      review("hour", "limited"),
      { allowance: { per_hour: 10, used_hour: 10, per_day: 50, used_day: 10 } },
      "You have used your model allowance for this hour, so this review has the checks alone. It comes back within the hour: review again then.",
    ],
    [
      "the day's allowance, still used up",
      review("day", "limited"),
      { allowance: { per_hour: 10, used_hour: 2, per_day: 50, used_day: 50 } },
      "You have used your model allowance for the last 24 hours, so this review has the checks alone. It comes back within a day: review again then.",
    ],
    [
      "the allowance, with room now",
      review("hour", "limited"),
      {},
      "You had used your model allowance when you asked, so this review has the checks alone. Review again for the coach's observations.",
    ],
  ])("words a review with its checks alone from what it recorded: %s", (_, r, state, text) => {
    expect(runNote(r, now(state), NAMES)).toEqual({ tone: "info", text, offer: null });
  });

  it("regression: words an offline review from what it recorded, not from the person's coach now", () => {
    const note = runNote(review("no_model"), now({ source: "bank", model_available: false }), NAMES);

    expect(note?.text).toBe(
      "No model was available when you asked, so this review has the checks alone. Your coach answers from the question bank now. To change it back, choose Model under “Coach answers from” on any hunt, then review again.",
    );
  });

  it("says only that the coach is paused: a review's checks alone say nothing more meanwhile", () => {
    expect(runNote(review("no_model"), now({ paused: true, model_available: false }), NAMES)).toBeNull();
  });

  it.each([
    ["review", "error", "danger", "The model could not review the plan just now, so it has the checks alone."],
    ["review", "dropped", "warn", "The coach was paused before it could answer."],
    ["ask", "error", "danger", "The model could not answer just now."],
  ] as const)(
    "gives the server's sentence for a %s that ended %s, in a complete sentence, with Try again",
    (kind, status, tone, text) => {
      const r = run({ kind, status, error: text.slice(0, -1) });
      expect(runNote(r, now(), NAMES)).toEqual({ tone, text, offer: "retry" });
    },
  );

  it("says nothing of a run the coach is answering, and that one past its time wasn't answered", () => {
    const queued = run({ status: "queued" });
    expect(runNote(queued, now({ busy: BUSY, runs: [queued] }), NAMES)).toBeNull();
    expect(runNote(queued, now({ runs: [queued] }), NAMES)).toEqual({
      tone: "danger",
      text: "The coach didn't answer in time, so this review has the checks alone.",
      offer: "retry",
    });
    expect(runNote(run({ kind: "ask", status: "queued" }), now(), NAMES)?.text).toBe(
      "The coach didn't answer this question in time.",
    );
  });

  it("says when the coach couldn't be read, with Check again", () => {
    const queued = run({ status: "queued" });
    expect(runNote(queued, now({ busy: BUSY, runs: [queued] }, { waits: false, readFailed: true }), NAMES)).toEqual({
      tone: "danger",
      text: "Could not check whether the coach has answered.",
      offer: "recheck",
    });
  });

  it("says nothing more of a run a model answered", () => {
    expect(runNote(run({ status: "ok" }), now(), NAMES)).toBeNull();
    expect(runNote(run({ status: "redacted" }), now(), NAMES)).toBeNull();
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
