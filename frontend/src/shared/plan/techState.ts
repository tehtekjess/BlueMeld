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
  if (t.answer) return "answered";
  const outcomes = stepsOf(t).map((k) => k.outcome);
  if (outcomes.every((o) => o === "todo")) return "open";
  return outcomes.every((o) => o === "cant") ? "blocked" : "working";
}

/** Where a technical question stands: "In progress". */
export function statusLook(status: TechStatus): Look {
  return STATUS_LOOK[status];
}
