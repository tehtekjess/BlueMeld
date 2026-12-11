// Where a technical question and its queries stand, in words and the badge that shows it (SPEC 2.21).
import type { StepOutcome, TechQuestion, TechStep } from "../types";

/** A label, and the classes of the badge that shows it. */
export interface Look {
  label: string;
  badge: string;
}

/** What a query or an action can come to, in the order a list offers it. */
export const OUTCOMES = [
  "todo",
  "running",
  "done",
  "found",
  "nothing",
  "cant",
] as const satisfies readonly StepOutcome[];

const OUTCOME_LOOK: Readonly<Record<StepOutcome, Look>> = {
  todo: { label: "Not started", badge: "badge badge-outline" },
  running: { label: "Running", badge: "badge badge-info" },
  done: { label: "Done", badge: "badge" },
  found: { label: "Found something", badge: "badge badge-accent" },
  nothing: { label: "Nothing found", badge: "badge" },
  cant: { label: "Couldn't check", badge: "badge badge-warn" },
};

/** What came of a query or an action: "Found something". */
export function outcomeLook(outcome: StepOutcome): Look {
  return OUTCOME_LOOK[outcome];
}

/** Whether a query is still to be run, or to be finished. */
export function isLeft(outcome: StepOutcome): boolean {
  return outcome === "todo" || outcome === "running";
}

/** The order in which what came of several is told: what came back, then what is left to run. */
const TOLD = ["found", "nothing", "done", "cant", "running", "todo"] as const satisfies readonly StepOutcome[];

/** What came of several queries or actions, counted: "1 found something, 2 not started". */
export function outcomeCounts(steps: readonly TechStep[]): string {
  return TOLD.map((o) => ({ n: steps.filter((k) => k.outcome === o).length, label: outcomeLook(o).label }))
    .filter(({ n }) => n > 0)
    .map(({ n, label }) => `${n} ${label.toLowerCase()}`)
    .join(", ");
}

/** Where a technical question stands. */
export type TechStatus = "open" | "working" | "blocked" | "answered";

const STATUS_LOOK: Readonly<Record<TechStatus, Look>> = {
  open: { label: "Open", badge: "badge" },
  working: { label: "In progress", badge: "badge badge-info" },
  blocked: { label: "Blocked", badge: "badge badge-warn" },
  answered: { label: "Answered", badge: "badge badge-ok" },
};

/** The queries and actions of a technical question, whatever source they run on. */
export function stepsOf(t: Pick<TechQuestion, "sources">): TechStep[] {
  return t.sources.flatMap((s) => s.steps);
}

/** How many queries a technical question may have and still be shown whole. */
const MOST_SHOWN = 12;

/** Whether a technical question has more queries than are shown until they are asked for. */
export function hasMany(t: Pick<TechQuestion, "sources">): boolean {
  return stepsOf(t).length > MOST_SHOWN;
}

/** Answered once it has an answer; blocked when none of its queries could be run; open until one is started; else in
 * progress. */
export function techStatus(t: TechQuestion): TechStatus {
  return statusFrom(
    t.answer !== null,
    stepsOf(t).map((k) => k.outcome),
  );
}

/** The same, from whether it is answered and what came of its queries. */
export function statusFrom(answered: boolean, outcomes: readonly StepOutcome[]): TechStatus {
  if (answered) return "answered";
  if (outcomes.every((o) => o === "todo")) return "open";
  return outcomes.every((o) => o === "cant") ? "blocked" : "working";
}

/** Where a technical question stands: "In progress". */
export function statusLook(status: TechStatus): Look {
  return STATUS_LOOK[status];
}
