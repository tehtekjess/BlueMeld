// What every row of the plan's lists reads from the plan around it (SPEC 2.21).
import type { PlanHypothesis, PlanList, PlanQuestion, PlanRequirement } from "../types";
import { useMe } from "../auth";
import { tacticGroups, tacticNameIn, type TacticGroup } from "./hypotheses";
import { useHypothesisChanges, type HypothesisChanges, type PlanSource } from "./listData";
import type { PlanDialog } from "./PlanDialogs";
import { useQuestionChanges, type QuestionChanges } from "./questionData";
import type { Reader, Under } from "./questions";

export interface PlanRows {
  reader: Reader;
  list: PlanList;
  /** Every tactic, with all that is under it. */
  groups: readonly TacticGroup[];
  /** The requirements on the list, in order; null when they couldn't be loaded. */
  requirements: readonly PlanRequirement[] | null;
  changes: HypothesisChanges;
  questionChanges: QuestionChanges;
  open: (d: PlanDialog) => void;
}

export interface PlanRowsOptions {
  list: PlanList;
  requirements: readonly PlanRequirement[] | null;
  source: PlanSource;
  /** Open a dialog over the list. */
  open: (d: PlanDialog) => void;
}

export function usePlanRows({ list, requirements, source, open }: PlanRowsOptions): PlanRows {
  const id = useMe().user.id;
  const { planKey, team } = source;
  return {
    reader: { id, decides: list.decides, orders: list.orders },
    list,
    groups: tacticGroups(list),
    requirements,
    changes: useHypothesisChanges(planKey, team.id),
    questionChanges: useQuestionChanges(planKey, team.id),
    open,
  };
}

/** Each requirement's place on the list, by id. */
export function placesOf(requirements: readonly PlanRequirement[]): ReadonlyMap<string, number> {
  return new Map(requirements.map((r, i) => [r.id, i + 1]));
}

/** What a question sits under, in words. */
export interface Place {
  /** "Initial access", for a hypothesis's tactic; "Requirement 4"; "Requirement closed", once it is. */
  head: string;
  /** The hypothesis's words, or the requirement's. */
  text: string;
  closed: boolean;
}

/** The part of the plan that names what a question sits under. */
export type Named = Pick<PlanRows, "groups" | "requirements"> & { list: Pick<PlanList, "hypotheses"> };

function hypothesisPlace(h: PlanHypothesis | undefined, groups: readonly TacticGroup[]): Place | null {
  return h ? { head: tacticNameIn(groups, h.tactic), text: h.text, closed: false } : null;
}

/** "Requirement 4"; "Requirement" alone when its place isn't known. */
function requirementHead(id: string, requirements: readonly PlanRequirement[] | null): string {
  const n = placesOf(requirements ?? []).get(id);
  return n === undefined ? "Requirement" : `Requirement ${n}`;
}

/** Where a question is on the plan; null when that can't be said. */
export function placeOf(q: PlanQuestion, { list, groups, requirements }: Named): Place | null {
  const r = q.requirement;
  if (!r)
    return hypothesisPlace(
      list.hypotheses.find((h) => h.id === q.hypothesis_id),
      groups,
    );
  if (!r.on_list) return { head: "Requirement closed", text: r.text, closed: true };
  return { head: requirementHead(r.id, requirements), text: r.text, closed: false };
}

/** What something sits under, or would be moved under, in a few words: a hypothesis's own, or "Requirement 4". */
export function underName(under: Under | null, { list, requirements }: Named): string {
  if (under?.kind === "requirement") return requirementHead(under.id, requirements);
  return list.hypotheses.find((h) => h.id === under?.id)?.text ?? "A hypothesis no longer on the plan";
}
