// What the plan's list shows: all of it, or what it is narrowed to (SPEC 2.21).
import { plural } from "../format";
import type { PlanList, PlanQuestion } from "../types";
import { byHypothesis, hypothesesCount, waits, type TacticGroup } from "./hypotheses";
import { answeredWords, questionCounts } from "./questions";

/** How the list is arranged: hypotheses and their questions under each tactic, or the questions in the order they are
 * worked. */
export type PlanView = "tactic" | "priority";

/** What the list is narrowed to, if anything: one tactic, by its shortname, or what waits for approval. */
export type Narrowed = { tactic: string } | "waiting" | null;

/** What of the plan the list shows, and what to call the narrowing. */
export interface Shown {
  /** The tactics, each with the hypotheses that show under it. */
  groups: readonly TacticGroup[];
  /** The questions that show under each hypothesis, by its id. */
  under: ReadonlyMap<string, readonly PlanQuestion[]>;
  /** The questions that show and sit under no hypothesis: asked straight under a requirement. */
  loose: readonly PlanQuestion[];
  /** Every question that shows, in the order they are worked. */
  questions: readonly PlanQuestion[];
  narrowed: { tactic?: string; label: string } | null;
}

/** The whole plan has more hypotheses, or more questions, than can be read open: its tactics open folded. */
const LONG = { hypotheses: 30, questions: 40 } as const;

export function isLong(list: PlanList): boolean {
  return list.hypotheses.length > LONG.hypotheses || list.questions.length > LONG.questions;
}

function shownWith(
  groups: readonly TacticGroup[],
  questions: readonly PlanQuestion[],
  narrowed: Shown["narrowed"],
): Shown {
  const listed = new Set(groups.flatMap((g) => g.hypotheses.map((h) => h.id)));
  const loose = questions.filter((q) => q.hypothesis_id === null || !listed.has(q.hypothesis_id));
  return { groups, under: byHypothesis(questions), loose, questions, narrowed };
}

/** Only what waits: the questions that do, under their hypotheses, whether those wait too or not. */
function onlyWaiting(list: PlanList, groups: readonly TacticGroup[]): Shown {
  const questions = list.questions.filter(waits);
  const under = byHypothesis(questions);
  const waiting = groups
    .map((g) => ({ ...g, hypotheses: g.hypotheses.filter((h) => waits(h) || under.has(h.id)) }))
    .filter((g) => g.hypotheses.length > 0);
  return shownWith(waiting, questions, { label: "what is waiting" });
}

/** Only one tactic, with the questions under its hypotheses. */
function onlyTactic(list: PlanList, g: TacticGroup): Shown {
  const here = new Set(g.hypotheses.map((h) => h.id));
  const questions = list.questions.filter((q) => q.hypothesis_id !== null && here.has(q.hypothesis_id));
  return shownWith([g], questions, { tactic: g.id, label: g.name });
}

/** What the list shows of the plan. A narrowing that has nothing left to show is over: the last thing waiting was
 * decided, or the tactic has left the list. */
export function shownOf(list: PlanList, groups: readonly TacticGroup[], narrowed: Narrowed): Shown {
  const all = (): Shown =>
    shownWith(
      groups.filter((g) => g.hypotheses.length > 0),
      list.questions,
      null,
    );
  if (narrowed === null) return all();
  if (narrowed === "waiting") return waitingCount(list) > 0 ? onlyWaiting(list, groups) : all();
  const only = groups.find((g) => g.id === narrowed.tactic);
  return only ? onlyTactic(list, only) : all();
}

/** How much waits for approval on the plan. */
export function waitingCount(list: PlanList): number {
  return [...list.hypotheses, ...list.questions].filter(waits).length;
}

/** The line beside the list's heading: "8 hypotheses · 4 of 13 questions answered"; while it is narrowed, how many of
 * them show, "2 of 8 hypotheses · 3 of 13 questions", or how much waits. By priority, the questions alone. Those suggested don't count,
 * and what there is none of isn't said. */
export function countsLine(list: PlanList, shown: Shown, view: PlanView): string {
  if (shown.narrowed && shown.narrowed.tactic === undefined) return `${waitingCount(list)} waiting for approval`;
  const said =
    view === "tactic" ? [hypothesesLine(list, shown), questionsLine(list, shown)] : [questionsLine(list, shown)];
  return said.filter(Boolean).join(" · ");
}

function hypothesesLine(list: PlanList, { groups, narrowed }: Shown): string {
  const all = list.hypotheses.filter((h) => h.state === "current").length;
  if (all === 0) return "";
  if (!narrowed) return hypothesesCount(all);
  const some = groups.flatMap((g) => g.hypotheses).filter((h) => h.state === "current").length;
  return `${some} of ${hypothesesCount(all)}`;
}

function questionsLine(list: PlanList, { questions, narrowed }: Shown): string {
  const all = questionCounts(list.questions);
  if (all.questions === 0 || !narrowed) return answeredWords(all);
  return `${questionCounts(questions).questions} of ${plural(all.questions, "question")}`;
}
