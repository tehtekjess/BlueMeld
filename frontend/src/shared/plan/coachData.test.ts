// When the coach panel asks again (SPEC 5): while the coach is answering the person, until its time is up, and not
// once a read has failed; and which queued run it is still answering.
import { describe, expect, it } from "vitest";
import type { PlanCoach, PlanCoachRun } from "@shared/types";
import { answering, coachWaits } from "./coachData";

const BUSY = { investigation_id: null, since: "2026-12-11T10:00:00Z", until: "2026-12-11T10:03:00Z" };
const AT_10_01 = Date.parse("2026-12-11T10:01:00Z");
const AT_10_04 = Date.parse("2026-12-11T10:04:00Z");

const coach = (busy: PlanCoach["busy"]): PlanCoach => ({
  mode: "guided",
  model_available: true,
  source: "model",
  paused: false,
  busy,
  allowance: { per_hour: 0, used_hour: 0, per_day: 0, used_day: 0 },
  runs: [],
});

const queued = (asked_at: string): PlanCoachRun => ({
  id: 1,
  kind: "review",
  question: null,
  status: "queued",
  asked_at,
  checks: [],
  alone: null,
  observations: [],
  reading: null,
  answer: null,
  model: null,
  error: null,
});

describe("coachWaits", () => {
  it("waits while the coach holds the person, on a board as on the plan (regression: a board's question never polled)", () => {
    expect(coachWaits({ data: coach({ ...BUSY, investigation_id: "inv_1" }), status: "success" }, AT_10_01)).toBe(true);
    expect(coachWaits({ data: coach(BUSY), status: "success" }, AT_10_01)).toBe(true);
  });

  it("stops once its time is up, or a read has failed (regression: it polled a queued run for up to a day)", () => {
    expect(coachWaits({ data: coach(BUSY), status: "success" }, AT_10_04)).toBe(false);
    expect(coachWaits({ data: coach(BUSY), status: "error" }, AT_10_01)).toBe(false);
    expect(coachWaits({ data: coach(null), status: "success" }, AT_10_01)).toBe(false);
  });
});

describe("answering", () => {
  it("is the queued run that holds the person, while the panel waits", () => {
    expect(answering(queued(BUSY.since), coach(BUSY), true)).toBe(true);
    expect(answering(queued(BUSY.since), coach(BUSY), false)).toBe(false);
    expect(answering(queued("2026-12-11T09:00:00Z"), coach(BUSY), true)).toBe(false); // queued past its time
    expect(answering(queued(BUSY.since), coach(null), true)).toBe(false);
  });
});
