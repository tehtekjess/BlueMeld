// What the plan's list shows: all of it, or what it is narrowed to (SPEC 2.21).
import { plural } from "../format";
import type { PlanList, PlanQuestion } from "../types";
import { byHypothesis, hypothesesCount, waits, type TacticGroup } from "./hypotheses";
import { isNarrowed, keeps, waitingCount, type PlanFilter } from "./planFilter";
import { answeredWords, questionCounts, standingOf } from "./questions";

/** How the list is arranged: hypotheses and their questions under each tactic, or the questions in the order they are
 * worked. */
export type PlanView = "tactic" | "priority";

/** What of the plan the list shows. */
export interface Shown {
  /** The tactics, each with the hypotheses that show under it. */
  groups: readonly TacticGroup[];
  /** The questions that show under each hypothesis, by its id. */
  under: ReadonlyMap<string, readonly PlanQuestion[]>;
  /** The questions that show and sit under no hypothesis: asked straight under a requirement. */
  loose: readonly PlanQuestion[];
  /** Every question that shows, in the order they are worked. */
  questions: readonly PlanQuestion[];
  /** What it is narrowed to; null while all of it shows. */
  narrowed: PlanFilter | null;
}

/** The whole plan has more hypotheses, or more questions, than can be read open: its tactics open folded. */
const LONG = { hypotheses: 30, questions: 40 } as const;

export function isLong(list: PlanList): boolean {
  return list.hypotheses.length > LONG.hypotheses || list.questions.length > LONG.questions;
}

function shownWith(
  groups: readonly TacticGroup[],
  questions: readonly PlanQuestion[],
  narrowed: PlanFilter | null,
): Shown {
  const listed = new Set(groups.flatMap((g) => g.hypotheses.map((h) => h.id)));
  const loose = questions.filter((q) => q.hypothesis_id === null || !listed.has(q.hypothesis_id));
  return { groups, under: byHypothesis(questions), loose, questions, narrowed };
}

/** The tactics with only some of their hypotheses; one that is left with none goes, unless `stays` says otherwise. */
function withOnly(
  groups: readonly TacticGroup[],
  keep: (h: TacticGroup["hypotheses"][number]) => boolean,
  stays: (g: TacticGroup) => boolean = () => false,
): TacticGroup[] {
  return groups
    .filter((g) => g.hypotheses.some(keep) || stays(g))
    .map((g) => ({ ...g, hypotheses: g.hypotheses.filter(keep) }));
}

/** Only what waits: the questions that do, under their hypotheses, whether those wait too or not. */
function onlyWaiting(list: PlanList, groups: readonly TacticGroup[], filter: PlanFilter): Shown {
  const questions = list.questions.filter(waits);
  const under = byHypothesis(questions);
  return shownWith(
    withOnly(groups, (h) => waits(h) || under.has(h.id)),
    questions,
    filter,
  );
}

/** What the list shows of the plan, narrowed to `filter`, as far as that is in force (`inForce`). A tactic that is
 * chosen and has no hypothesis at all still shows, to say so. */
export function shownOf(
  list: PlanList,
  groups: readonly TacticGroup[],
  { filter, readerId }: { filter: PlanFilter; readerId: string },
): Shown {
  if (filter.waiting) return onlyWaiting(list, groups, filter);
  const kept = keeps(filter, list, readerId);
  const blank = (g: TacticGroup): boolean => g.id === filter.tactic && g.hypotheses.length === 0;
  return shownWith(
    withOnly(groups, kept.hypothesis, blank),
    list.questions.filter(kept.question),
    isNarrowed(filter) ? filter : null,
  );
}

/** Whether the list has nothing to show in this view. */
export function isBlank({ groups, loose, questions }: Shown, view: PlanView): boolean {
  return view === "tactic" ? groups.length === 0 && loose.length === 0 : questions.length === 0;
}

/** The line beside the list's heading: "8 hypotheses · 4 of 13 questions answered"; while it is narrowed, how many of
 * them show, "2 of 8 hypotheses · 3 of 13 questions shown", or how much waits. By priority, the questions alone. Those
 * suggested don't count, and what there is none of isn't said. */
export function countsLine(list: PlanList, shown: Shown, view: PlanView): string {
  if (shown.narrowed?.waiting) return `${waitingCount(list)} waiting for approval`;
  const said =
    view === "tactic" ? [hypothesesLine(list, shown), questionsLine(list, shown)] : [questionsLine(list, shown)];
  const line = said.filter(Boolean).join(" · ");
  return line && shown.narrowed ? `${line} shown` : line;
}

function hypothesesLine(list: PlanList, { groups, narrowed }: Shown): string {
  const all = list.hypotheses.filter((h) => h.state === "current").length;
  if (all === 0) return "";
  if (!narrowed) return hypothesesCount(all);
  const some = groups.flatMap((g) => g.hypotheses).filter((h) => h.state === "current").length;
  return `${some} of ${hypothesesCount(all)}`;
}

/** "4 in progress": the questions that an open investigation works; empty while there are none. */
function workingWords({ questions }: PlanList): string {
  const working = questions.filter((q) => q.state === "current" && standingOf(q) === "working").length;
  return working === 0 ? "" : `${working} in progress`;
}

function questionsLine(list: PlanList, { questions, narrowed }: Shown): string {
  const all = questionCounts(list.questions);
  if (all.questions === 0 || !narrowed) return [answeredWords(all), workingWords(list)].filter(Boolean).join(" · ");
  return `${questionCounts(questions).questions} of ${plural(all.questions, "question")}`;
}
