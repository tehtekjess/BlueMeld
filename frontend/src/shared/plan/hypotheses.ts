// The plan's hypotheses, apart from any screen: grouped by tactic, and what an edit of one changes (SPEC 2.21).
import { plural } from "../format";
import type {
  HypothesisVerdict,
  PlanHypothesis,
  PlanHypothesisChange,
  PlanItemState,
  PlanList,
  PlanNotExpected,
  PlanQuestion,
  PlanTactic,
} from "../types";
import { questionCounts, type QuestionCounts } from "./questions";
import { tacticGloss, tacticName } from "./tactics";

/** One tactic of the matrix, with what the plan holds under it. */
export interface TacticGroup extends QuestionCounts {
  /** The tactic's shortname ("initial-access"). */
  id: string;
  name: string;
  /** What it covers in plain words; undefined for a tactic BlueMeld has no words for. */
  gloss: string | undefined;
  /** Those on the plan, then those suggested, each oldest first. */
  hypotheses: readonly PlanHypothesis[];
  /** How many hypotheses are on the plan. */
  current: number;
  /** How much is suggested and waits for approval, the questions under its hypotheses included. */
  suggested: number;
  /** How much waits for approval: what is suggested, and changes suggested to what is on the plan. */
  waiting: number;
  ttpReports: number;
  /** TTP reports were filed under it, but no hypothesis on the plan expects it. */
  unexpected: boolean;
  /** Why the team expects to find nothing under it, while it does. */
  notExpected: PlanNotExpected | null;
}

/** Whether something about a hypothesis or a question waits for approval: the thing itself, or a change to it. */
export function waits(item: { state: PlanItemState; change: object | null }): boolean {
  return item.state === "suggested" || item.change !== null;
}

/** The questions under each hypothesis, by its id, in the order given. */
export function byHypothesis(questions: readonly PlanQuestion[]): ReadonlyMap<string, readonly PlanQuestion[]> {
  const under = new Map<string, PlanQuestion[]>();
  for (const q of questions) {
    if (q.hypothesis_id !== null) under.set(q.hypothesis_id, [...(under.get(q.hypothesis_id) ?? []), q]);
  }
  return under;
}

/** The server's tactics, then any other that a hypothesis is under (one the catalog no longer holds), so that every
 * hypothesis shows somewhere. */
function tacticsOf(list: PlanList): PlanTactic[] {
  const known = new Set(list.tactics.map((t) => t.id));
  const others = new Set(list.hypotheses.map((h) => h.tactic).filter((id) => !known.has(id)));
  return [...list.tactics, ...[...others].map((id) => ({ id, name: id, ttp_reports: 0, not_expected: null }))];
}

/** Every tactic in the matrix's order, with its hypotheses, and counts of the questions under them. */
export function tacticGroups(list: PlanList): TacticGroup[] {
  const under = byHypothesis(list.questions);
  return tacticsOf(list).map((t) => {
    const hypotheses = list.hypotheses.filter((h) => h.tactic === t.id);
    const current = hypotheses.filter((h) => h.state === "current").length;
    const asked = hypotheses.flatMap((h) => under.get(h.id) ?? []);
    return {
      id: t.id,
      name: tacticName(t),
      gloss: tacticGloss(t.id),
      hypotheses,
      current,
      ...questionCounts(asked),
      ...waitingCounts([...hypotheses, ...asked]),
      ttpReports: t.ttp_reports,
      unexpected: current === 0 && t.ttp_reports > 0,
      notExpected: t.not_expected,
    };
  });
}

/** How much of what is listed is suggested, and how much waits for approval in all. */
export function waitingCounts(
  items: readonly { state: PlanItemState; change: object | null }[],
): Pick<TacticGroup, "suggested" | "waiting"> {
  return {
    suggested: items.filter((x) => x.state === "suggested").length,
    waiting: items.filter(waits).length,
  };
}

/** What waits in one group of the list: "1 suggested", "2 changes waiting", or "3 waiting" for some of each; empty for nothing. */
export function waitingWords(g: Pick<TacticGroup, "suggested" | "waiting">): string {
  if (g.waiting === 0) return "";
  if (g.suggested === g.waiting) return `${g.suggested} suggested`;
  return g.suggested === 0 ? `${plural(g.waiting, "change")} waiting` : `${g.waiting} waiting`;
}

/** "2 hypotheses", "1 hypothesis". */
export function hypothesesCount(n: number): string {
  return plural(n, "hypothesis", "hypotheses");
}

/** The name of the tactic a hypothesis is under, or would move to. */
export function tacticNameIn(groups: readonly TacticGroup[], id: string): string {
  return groups.find((g) => g.id === id)?.name ?? tacticName({ id, name: id });
}

/** "Add a hypothesis" for someone who decides, "Suggest a hypothesis" for anyone else; and so for "a question". */
export function addLabel(decides: boolean, what = "a hypothesis"): string {
  return `${decides ? "Add" : "Suggest"} ${what}`;
}

/** What a hypothesis is written with. */
export interface HypothesisDraft {
  tactic: string;
  text: string;
  why: string;
  requirement_ids: readonly string[];
  verdict: HypothesisVerdict;
}

/** What an edit sends: the fields it changes. */
export type HypothesisPatch = Partial<HypothesisDraft>;

/** What an editor opens on: the hypothesis, with the reader's own waiting change made. */
export function draftOf(h: PlanHypothesis, own: PlanHypothesisChange | null): HypothesisDraft {
  return {
    tactic: own?.tactic ?? h.tactic,
    text: own?.text ?? h.text,
    why: own?.why ?? h.why,
    requirement_ids: own?.requirement_ids ?? h.requirement_ids,
    verdict: h.verdict,
  };
}

/** The same ids, in any order. */
export function sameIds(a: readonly string[], b: readonly string[]): boolean {
  const set = new Set(a);
  return set.size === new Set(b).size && b.every((id) => set.has(id));
}

/** The fields of `draft` that differ from `from`, with no space around the words. */
export function changedFields(from: HypothesisDraft, draft: HypothesisDraft): HypothesisPatch {
  const patch: HypothesisPatch = {};
  const text = draft.text.trim();
  const why = draft.why.trim();
  if (text !== from.text) patch.text = text;
  if (why !== from.why) patch.why = why;
  if (draft.tactic !== from.tactic) patch.tactic = draft.tactic;
  if (draft.verdict !== from.verdict) patch.verdict = draft.verdict;
  if (!sameIds(from.requirement_ids, draft.requirement_ids)) patch.requirement_ids = draft.requirement_ids;
  return patch;
}

/** What a suggested change would set to something else: null for a field it leaves as it is. */
export interface ChangeShown {
  text: string | null;
  tactic: string | null;
  why: string | null;
  /** The places on the list of the requirements it adds, and of those it takes away. */
  added: number[];
  removed: number[];
  /** It sets other requirements, and which can't be said: the list couldn't be loaded. */
  unnamed: boolean;
  /** It would change nothing: the hypothesis says this already. */
  nothing: boolean;
}

/** A suggested change against the hypothesis as it is now, which may have been edited since it was suggested.
 * `places` gives each requirement's place on the list (null when it couldn't be loaded); one that is no longer on it
 * isn't shown. */
export function changeShown(
  h: PlanHypothesis,
  c: PlanHypothesisChange,
  places: ReadonlyMap<string, number> | null,
): ChangeShown {
  const differs = (before: string, after: string | null): string | null => (after === before ? null : after);
  const after = c.requirement_ids ?? h.requirement_ids;
  const ties = {
    added: after.filter((id) => !h.requirement_ids.includes(id)),
    removed: h.requirement_ids.filter((id) => !after.includes(id)),
  };
  const placesOf = (ids: readonly string[]): number[] =>
    ids
      .map((id) => places?.get(id))
      .filter((n) => n !== undefined)
      .sort((a, b) => a - b);
  const shown = {
    text: differs(h.text, c.text),
    tactic: differs(h.tactic, c.tactic),
    why: differs(h.why, c.why),
    added: placesOf(ties.added),
    removed: placesOf(ties.removed),
  };
  const unnamed = places === null && ties.added.length + ties.removed.length > 0;
  const reties = unnamed || shown.added.length + shown.removed.length > 0;
  const nothing = !reties && [shown.text, shown.tactic, shown.why].every((f) => f === null);
  return { ...shown, unnamed, nothing };
}
