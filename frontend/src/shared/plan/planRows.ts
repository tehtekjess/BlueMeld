// What every row of the plan's lists reads from the plan around it (SPEC 2.21).
import { useLocation } from "react-router-dom";
import type { Me, PlanHypothesis, PlanList, PlanQuestion, PlanRequirement } from "../types";
import { useMe } from "../auth";
import { tacticGroups, tacticNameIn, type TacticGroup } from "./hypotheses";
import {
  useHypothesisChanges,
  useTacticChanges,
  type HypothesisChanges,
  type PlanSource,
  type TacticChanges,
} from "./listData";
import type { PlanDialog } from "./PlanDialogs";
import { useQuestionChanges, type QuestionChanges } from "./questionData";
import type { Reader, Under } from "./questions";
import { linkedRow } from "./useRevealed";

export interface PlanRows {
  reader: Reader;
  /** The reader is someone who can own a question. */
  owns: boolean;
  source: PlanSource;
  list: PlanList;
  /** Every tactic, with all that is under it. */
  groups: readonly TacticGroup[];
  /** The requirements on the list, in order; null when they couldn't be loaded. */
  requirements: readonly PlanRequirement[] | null;
  changes: HypothesisChanges;
  questionChanges: QuestionChanges;
  tacticChanges: TacticChanges;
  /** An investigation's page, in the area that shows the plan. */
  boardPath: (id: string) => string;
  /** Start an investigation from a question. */
  start: (q: PlanQuestion) => void;
  /** The question a link has led to, by its id: it shows marked for a moment. */
  found: string | null;
  open: (d: PlanDialog) => void;
}

export interface PlanRowsOptions {
  list: PlanList;
  requirements: readonly PlanRequirement[] | null;
  source: PlanSource;
  /** Open a dialog over the list. */
  open: (d: PlanDialog) => void;
}

/** The roles of the Intel cell, whose people can own a question on any team's plan. */
const INTEL_ROLES: readonly string[] = ["intel", "intel_lead"];

/** Whether someone can own a question on a team's plan: those on the team, and the Intel cell. */
export function canOwn(me: Pick<Me, "org_roles" | "workspaces">, wsId: string): boolean {
  return me.org_roles.some((r) => INTEL_ROLES.includes(r)) || me.workspaces.some((w) => w.id === wsId);
}

export function usePlanRows({ list, requirements, source, open }: PlanRowsOptions): PlanRows {
  const me = useMe();
  const { planKey, team, boardPath, onStart } = source;
  return {
    reader: {
      id: me.user.id,
      decides: list.decides,
      orders: list.orders,
      links: list.links,
      starts: onStart !== undefined,
    },
    owns: canOwn(me, team.id),
    source,
    list,
    groups: tacticGroups(list),
    requirements,
    changes: useHypothesisChanges(planKey, team.id),
    questionChanges: useQuestionChanges(planKey, team.id),
    tacticChanges: useTacticChanges(planKey, team.id),
    boardPath,
    start: (q) => onStart?.({ q, hypothesis: list.hypotheses.find((h) => h.id === q.hypothesis_id)?.text }),
    found: linkedRow(useLocation().hash),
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
