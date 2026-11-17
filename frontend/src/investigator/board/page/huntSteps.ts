// The what's-next strip's logic: from what is on the board, which of the five steps of a hunt are done,
// which is next, and the one action that moves it on (SPEC Part 9). Pure, so the strip only renders it.
import type { Chip, TTPReportRow } from "@shared/types";

/** The steps of a hunt, in order. */
export const STEP_KEYS = ["collect", "tag", "timeline", "report", "submit"] as const;
export type StepKey = (typeof STEP_KEYS)[number];
export type StepState = "done" | "current" | "todo";

/** The TTP report fields the strip reads. */
export type WorkReport = Pick<TTPReportRow, "id" | "key" | "status" | "completeness" | "blocking_gaps">;

/** What is on the board, as the strip counts it. */
export interface BoardWork {
  /** Evidence items not tombstoned. */
  evidence: number;
  /** Values tagged on the board. */
  tagged: number;
  /** Values found on the cards but not tagged (`untaggedValues`). */
  untagged: number;
  events: number;
  reports: readonly WorkReport[];
  /** The board has a hypothesis. */
  hypothesis: boolean;
  managementSummary: string;
}

type ReportRef = Pick<WorkReport, "id" | "key">;

/** The one action the strip offers for the current step. */
export type NextAction =
  | { kind: "findings" }
  | { kind: "tag"; untagged: number }
  | { kind: "events" }
  | { kind: "report" }
  | { kind: "answer"; report: ReportRef }
  | { kind: "finish"; report: ReportRef; left: number }
  | { kind: "done" };

/** A gentle suggestion beside the action: set the hypothesis early on, or write Management's summary. */
export interface Extra {
  kind: "hypothesis" | "summary";
}

export interface NextSteps {
  steps: { key: StepKey; state: StepState }[];
  next: NextAction;
  extras: Extra[];
}

/** Reports past the team: Management has them (or has accepted them). */
const WITH_MANAGEMENT: readonly string[] = ["with_management", "accepted"];

/** Things left on a draft: the required items not met, or the blocking gaps its last check found if more. */
export function thingsLeft(r: Pick<WorkReport, "completeness" | "blocking_gaps">): number {
  const c = r.completeness;
  const required = c ? c.required_total - c.required_met : 0;
  return Math.max(required, r.blocking_gaps ?? 0);
}

/** How many values the cards show that nobody has tagged on any card; each value counts once. A check's values
 * don't count: it found nothing, so its values are nothing to tag. */
export function untaggedValues(
  cards: readonly { kind: string; chips: readonly Pick<Chip, "type" | "value" | "confirmed">[] }[],
): number {
  const key = (c: Pick<Chip, "type" | "value">): string => `${c.type}\u0000${c.value.toLowerCase()}`;
  const chips = cards.filter((c) => c.kind !== "check").flatMap((c) => c.chips);
  const tagged = new Set(chips.filter((c) => c.confirmed).map(key));
  return new Set(chips.filter((c) => !c.confirmed && !tagged.has(key(c))).map(key)).size;
}

function isDone(w: BoardWork): Record<StepKey, boolean> {
  const live = w.reports.filter((r) => r.status !== "withdrawn");
  const reported = live.length > 0;
  return {
    collect: w.evidence > 0,
    tag: w.tagged > 0,
    timeline: w.events > 0,
    report: reported,
    submit: reported && !live.some((r) => r.status === "draft" || r.status === "returned"),
  };
}

const ref = (r: WorkReport): ReportRef => ({ id: r.id, key: r.key });

/** What to do about the drafts: answer a returned report first, else finish the first draft. */
function submitAction(reports: readonly WorkReport[]): NextAction {
  const returned = reports.find((r) => r.status === "returned");
  if (returned) return { kind: "answer", report: ref(returned) };
  const draft = reports.find((r) => r.status === "draft");
  return draft ? { kind: "finish", report: ref(draft), left: thingsLeft(draft) } : { kind: "done" };
}

function actionFor(step: StepKey | undefined, w: BoardWork): NextAction {
  switch (step) {
    case "collect":
      return { kind: "findings" };
    case "tag":
      return { kind: "tag", untagged: w.untagged };
    case "timeline":
      return { kind: "events" };
    case "report":
      return { kind: "report" };
    case "submit":
      return submitAction(w.reports);
    case undefined:
      return { kind: "done" };
  }
}

function extrasFor(w: BoardWork, done: Record<StepKey, boolean>): Extra[] {
  const extras: Extra[] = [];
  if (!w.hypothesis && !done.report) extras.push({ kind: "hypothesis" });
  if (!w.managementSummary.trim() && w.reports.some((r) => WITH_MANAGEMENT.includes(r.status)))
    extras.push({ kind: "summary" });
  return extras;
}

/** The steps, the next action and the extras for a board. The current step is the first not done. */
export function nextSteps(w: BoardWork): NextSteps {
  const done = isDone(w);
  const current = STEP_KEYS.find((k) => !done[k]);
  return {
    steps: STEP_KEYS.map((key) => ({ key, state: stateOf(key, done, current) })),
    next: actionFor(current, w),
    extras: extrasFor(w, done),
  };
}

function stateOf(key: StepKey, done: Record<StepKey, boolean>, current: StepKey | undefined): StepState {
  if (done[key]) return "done";
  return key === current ? "current" : "todo";
}
