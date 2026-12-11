// What the coach panel on a plan says of the coach's state (SPEC 5), each in one sentence: why a review or a question
// can't be asked now, and why a review has its checks alone.
import type { CoachMode, PlanCoach, PlanCoachRun } from "../types";

/** The mode's name, as the panel's badge shows it. */
export const MODE_LABEL: Readonly<Record<CoachMode, string>> = {
  training: "Training mode",
  guided: "Guided mode",
  operational: "Operational mode",
};

/** Why each request can't be asked now; null when it can. */
export interface CoachBlocks {
  review: string | null;
  ask: string | null;
}

/** The person's model allowance that is used up, the hour's before the day's (a limit of 0 is none); null while both
 * have room. */
export function usedUp(allowance: PlanCoach["allowance"]): "hour" | "day" | null {
  if (allowance.per_hour > 0 && allowance.used_hour >= allowance.per_hour) return "hour";
  if (allowance.per_day > 0 && allowance.used_day >= allowance.per_day) return "day";
  return null;
}

function askBlock(coach: PlanCoach): string | null {
  if (coach.source === "bank")
    return "You chose the question bank for your coach, and asking about the plan needs a model.";
  if (!coach.model_available)
    return "Asking needs a model, and none is available under this organization's model policy.";
  const window = usedUp(coach.allowance);
  if (window === "hour") return "You have used your model allowance for this hour, so ask again later.";
  if (window === "day") return "You have used your model allowance for the last 24 hours, so ask again later.";
  return null;
}

/** Why the person can't ask for a review, or a question, now: the coach is paused, or still answering them; a
 * question also needs a model that may answer them, and allowance left. */
export function coachBlocks(coach: PlanCoach, intelCell: string): CoachBlocks {
  if (coach.paused) {
    const paused = `The coach is paused by the ${intelCell}.`;
    return { review: paused, ask: paused };
  }
  if (coach.busy) {
    const busy = "The coach is still answering your last question.";
    return { review: busy, ask: busy };
  }
  return { review: null, ask: askBlock(coach) };
}

/** What the panel says of a review that has no model's observations: why it has its checks alone, or why it failed.
 * Null for one still being read (the panel says so), or that a model answered. */
export function reviewNote(run: PlanCoachRun, coach: PlanCoach): string | null {
  switch (run.status) {
    case "offline":
      return coach.source === "bank"
        ? "You chose the question bank for your coach, so this review has the checks alone."
        : "No model is available under this organization's model policy, so this review has the checks alone.";
    case "limited":
      return "You had used your model allowance, so this review has the checks alone.";
    case "error":
    case "dropped":
      return run.error;
    case "queued":
    case "ok":
    case "redacted":
      return null;
  }
}

/** The person's latest review, and their questions, oldest first. */
export function runsOf(coach: PlanCoach): { review: PlanCoachRun | undefined; asked: PlanCoachRun[] } {
  return {
    review: coach.runs.find((r) => r.kind === "review"),
    asked: coach.runs.filter((r) => r.kind === "ask").reverse(),
  };
}
