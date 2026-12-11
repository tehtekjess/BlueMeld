// What the coach panel on a plan says of the coach's state (SPEC 5), each in one sentence that says what to do next:
// why a review or a question can't be asked now, and why a run has no answer from a model. A run is worded from what
// it recorded (a review's `alone`), and what to do about it from the coach as it is now.
import type { CalloutTone } from "../ui/Callout";
import type { CoachMode, PlanChecksAlone, PlanCoach, PlanCoachRun } from "../types";
import { answering } from "./coachData";

/** The mode's name, as the panel's badge shows it. */
export const MODE_LABEL: Readonly<Record<CoachMode, string>> = {
  training: "Training mode",
  guided: "Guided mode",
  operational: "Operational mode",
};

/** The organization's names the sentences use. */
export interface StateNames {
  intel: string;
  /** Its word for an investigation, lower-cased. */
  investigation: string;
}

/** Why a request can't be asked now. `lasting`: it holds until something changes elsewhere (the pause, the policy,
 * the person's choice, their allowance), so the question box gives way to it; otherwise it passes on its own (the
 * coach is still answering them). */
export interface Block {
  text: string;
  lasting: boolean;
}

/** Why each request can't be asked now; null when it can. */
export interface CoachBlocks {
  review: Block | null;
  ask: Block | null;
}

/** The coach as the panel reads it now: what it has, and whether it is still answering the person. */
export interface CoachNow {
  coach: PlanCoach;
  waits: boolean;
  /** The last read of the coach failed (it shows what it had). */
  readFailed: boolean;
}

/** The person's model allowance that is used up, the hour's before the day's (a limit of 0 is none); null while both
 * have room. */
export function usedUp(allowance: PlanCoach["allowance"]): "hour" | "day" | null {
  if (allowance.per_hour > 0 && allowance.used_hour >= allowance.per_hour) return "hour";
  if (allowance.per_day > 0 && allowance.used_day >= allowance.per_day) return "day";
  return null;
}

/** Where a person changes what their coach answers from: the coach's line above the box on any board. */
function changeBack(names: StateNames): string {
  return `To change it back, choose Model under “Coach answers from” on any ${names.investigation}`;
}

/** What the coach is still answering of the person's, while it holds them; null when it holds nobody. */
export function busyReason(now: CoachNow): string | null {
  const { coach, waits } = now;
  if (!waits || !coach.busy) return null;
  if (coach.busy.investigation_id !== null) return "The coach is still answering your question on a board.";
  const run = coach.runs.find((r) => answering(r, coach, waits));
  if (run?.kind === "review") return "The coach is still reading the plan for your review.";
  if (run?.kind === "ask") return "The coach is still answering your question below.";
  return "The coach is still answering your question on another team's plan.";
}

/** That the coach is paused, by whom, and who resumes it. */
export function pausedText(names: StateNames): string {
  return `The coach is paused by the ${names.intel}. It reviews and answers again once the ${names.intel} resumes it.`;
}

function askBlock(coach: PlanCoach, names: StateNames): Block | null {
  if (coach.paused) return { text: `You can ask again once the ${names.intel} resumes the coach.`, lasting: true };
  if (coach.source === "bank")
    return {
      text: `Asking needs a model, and you chose the question bank for your coach. ${changeBack(names)}.`,
      lasting: true,
    };
  if (!coach.model_available)
    return {
      text: "Asking needs a model, and none is available under this organization's model policy. An administrator sets the policy.",
      lasting: true,
    };
  const window = usedUp(coach.allowance);
  if (window === "hour")
    return {
      text: "You have used your model allowance for this hour, so ask again later: it comes back within the hour.",
      lasting: true,
    };
  if (window === "day")
    return {
      text: "You have used your model allowance for the last 24 hours, so ask again later: it comes back within a day.",
      lasting: true,
    };
  return null;
}

/** Why the person can't ask for a review, or a question, now: the coach is paused, or still answering them; a
 * question also needs a model that may answer them, and allowance left. */
export function coachBlocks(now: CoachNow, names: StateNames): CoachBlocks {
  const busy = busyReason(now);
  const asking = askBlock(now.coach, names);
  if (now.coach.paused) return { review: { text: pausedText(names), lasting: true }, ask: asking };
  const held = busy ? { text: busy, lasting: false } : null;
  return { review: held, ask: asking ?? held };
}

/** What the panel says of a run with no answer from a model: its tone, its sentence, and what it offers to do about
 * it (`retry`: ask again; `recheck`: read the coach again). */
export interface RunNote {
  tone: CalloutTone;
  text: string;
  offer: "retry" | "recheck" | null;
}

/** A queued run the coach is no longer answering, or that couldn't be checked on. */
function queuedNote(now: CoachNow, review: boolean): RunNote {
  if (now.readFailed)
    return { tone: "danger", text: "Could not check whether the coach has answered.", offer: "recheck" };
  const text = review
    ? "The coach didn't answer in time, so this review has the checks alone."
    : "The coach didn't answer this question in time.";
  return { tone: "danger", text, offer: "retry" };
}

/** Why a review would have its checks alone now: the person's choice, the policy, or their allowance; null while a
 * model may add to one. */
function aloneNow(coach: PlanCoach): PlanChecksAlone | null {
  if (coach.source === "bank") return "bank";
  if (!coach.model_available) return "no_model";
  return usedUp(coach.allowance);
}

/** Why a review has its checks alone when the reason still holds, with what to do about it. */
const STILL: Readonly<Record<PlanChecksAlone, (names: StateNames) => string>> = {
  bank: (names) =>
    `You chose the question bank for your coach, so this review has the checks alone. ${changeBack(names)}, then review again.`,
  no_model: () =>
    "No model is available under this organization's model policy, so this review has the checks alone. An administrator sets the policy.",
  hour: () =>
    "You have used your model allowance for this hour, so this review has the checks alone. It comes back within the hour: review again then.",
  day: () =>
    "You have used your model allowance for the last 24 hours, so this review has the checks alone. It comes back within a day: review again then.",
};

/** Why a review had its checks alone when it was asked for, once that no longer holds. */
const WAS: Readonly<Record<PlanChecksAlone, string>> = {
  bank: "You had chosen the question bank when you asked",
  no_model: "No model was available when you asked",
  hour: "You had used your model allowance when you asked",
  day: "You had used your model allowance when you asked",
};

/** What stands in the way of a review with a model's observations now, for one that had its checks alone for another
 * reason. */
const NOW: Readonly<Record<PlanChecksAlone, (names: StateNames) => string>> = {
  bank: (names) => `Your coach answers from the question bank now. ${changeBack(names)}, then review again.`,
  no_model: () => "No model is available under this organization's model policy now; an administrator sets the policy.",
  hour: () => "You have used your model allowance for this hour now; it comes back within the hour.",
  day: () => "You have used your model allowance for the last 24 hours now; it comes back within a day.",
};

/** Why a review has its checks alone, from what it recorded (a review recorded before it was kept: no model), and
 * what to do now. */
function aloneNote(alone: PlanChecksAlone | null, coach: PlanCoach, names: StateNames): string {
  const was = alone ?? "no_model";
  const now = aloneNow(coach);
  if (now === was) return STILL[was](names);
  const then = `${WAS[was]}, so this review has the checks alone.`;
  return `${then} ${now === null ? "Review again for the coach's observations." : NOW[now](names)}`;
}

/** A review with its checks alone: why, and what to do now; nothing more while the coach is paused. */
function aloneCallout(run: PlanCoachRun, now: CoachNow, names: StateNames): RunNote | null {
  return now.coach.paused ? null : { tone: "info", text: aloneNote(run.alone, now.coach, names), offer: null };
}

/** What the panel says of a review with no observations from a model, or of a question with no answer; null for
 * one being answered, or answered. While the coach is paused, a review's checks alone say nothing more: the panel
 * shows the pause. */
export function runNote(run: PlanCoachRun, now: CoachNow, names: StateNames): RunNote | null {
  const review = run.kind === "review";
  const sentence = (text: string | null): string => `${text ?? "The coach didn't answer"}.`;
  switch (run.status) {
    case "queued":
      return answering(run, now.coach, now.waits) ? null : queuedNote(now, review);
    case "error":
      return { tone: "danger", text: sentence(run.error), offer: "retry" };
    case "dropped":
      return { tone: "warn", text: sentence(run.error), offer: "retry" };
    case "offline":
    case "limited":
      return review ? aloneCallout(run, now, names) : { tone: "info", text: sentence(run.error), offer: "retry" };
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
