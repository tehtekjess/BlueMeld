// What a team's plan is narrowed to (SPEC 2.21): the rules the tactic strip, the filters and the address all follow.
import type { PlanHypothesis, PlanList, PlanQuestion, PlanRequirement } from "../types";
import { waits } from "./hypotheses";
import { isOpen } from "./questions";

export interface PlanFilter {
  /** Only what is still open: the questions to be answered, and the hypotheses that have one or have none yet. */
  open: boolean;
  /** Only the reader's own questions. */
  mine: boolean;
  /** Only one tactic, by its shortname. */
  tactic: string | null;
  /** Only what would help answer one of these requirements, by their ids; everything, for none. */
  requirements: readonly string[];
  /** Only what waits for approval; it is narrowed to nothing else then. */
  waiting: boolean;
}

export const NO_FILTER: PlanFilter = { open: false, mine: false, tactic: null, requirements: [], waiting: false };

/** What of a filter is on, in the order the filters are offered. */
export function filtersOn(f: PlanFilter): (keyof PlanFilter)[] {
  const on: Readonly<Record<keyof PlanFilter, boolean>> = {
    open: f.open,
    mine: f.mine,
    tactic: f.tactic !== null,
    requirements: f.requirements.length > 0,
    waiting: f.waiting,
  };
  return (["open", "mine", "tactic", "requirements", "waiting"] as const).filter((name) => on[name]);
}

export function isNarrowed(f: PlanFilter): boolean {
  return filtersOn(f).length > 0;
}

/** A filter with some of it changed. What waits for approval shows alone, so choosing that clears the rest, and
 * choosing anything else clears that. */
export function refined(f: PlanFilter, to: Partial<PlanFilter>): PlanFilter {
  return to.waiting ? { ...NO_FILTER, waiting: true } : { ...f, ...to, waiting: false };
}

/** What a filter is checked against: the plan as it is now. */
export interface Choices {
  list: PlanList;
  /** The tactics there are, by shortname. */
  tactics: readonly string[];
  /** The requirements on the list; null when they couldn't be loaded. */
  requirements: readonly PlanRequirement[] | null;
  /** The reader is someone who can own a question. */
  owns: boolean;
}

/** How much waits for approval on the plan. */
export function waitingCount(list: PlanList): number {
  return [...list.hypotheses, ...list.questions].filter(waits).length;
}

/** What is left of a filter, which may come from an old link: what the plan no longer has, or the reader can't choose,
 * is not a filter. */
export function inForce(f: PlanFilter, { list, tactics, requirements, owns }: Choices): PlanFilter {
  const listed = new Set(requirements?.map((r) => r.id));
  return {
    open: f.open,
    mine: f.mine && owns,
    tactic: f.tactic !== null && tactics.includes(f.tactic) ? f.tactic : null,
    requirements: f.requirements.filter((id) => listed.has(id)),
    waiting: f.waiting && waitingCount(list) > 0,
  };
}

/** Tests for what a filter keeps. */
export interface Keeps {
  question: (q: PlanQuestion) => boolean;
  hypothesis: (h: PlanHypothesis) => boolean;
}

/** Whether something that would help answer these requirements is kept. */
function helps(f: PlanFilter, ids: readonly string[]): boolean {
  return f.requirements.length === 0 || ids.some((id) => f.requirements.includes(id));
}

/** What the filter keeps of the plan, apart from what waits for approval (`planShown.ts`). A question is kept for
 * where it sits (its hypothesis's tactic and requirements, or its own requirement) and for what it is (still open, the
 * reader's own); a hypothesis for where it sits, and then for the questions kept under it. */
export function keeps(f: PlanFilter, list: PlanList, readerId: string): Keeps {
  const placed = (h: PlanHypothesis): boolean =>
    (f.tactic === null || h.tactic === f.tactic) && helps(f, h.requirement_ids);
  const byId = new Map(list.hypotheses.map((h) => [h.id, h]));
  const sits = (q: PlanQuestion): boolean => {
    const h = byId.get(q.hypothesis_id ?? "");
    return h ? placed(h) : f.tactic === null && helps(f, q.requirement ? [q.requirement.id] : []);
  };
  const wanted = (q: PlanQuestion): boolean => (!f.open || isOpen(q)) && (!f.mine || q.owner?.id === readerId);
  const asked = new Set(list.questions.map((q) => q.hypothesis_id));
  const wantedUnder = new Set(list.questions.filter(wanted).map((q) => q.hypothesis_id));
  // one that nobody has asked anything of is open too, while it is being tested
  const unasked = (h: PlanHypothesis): boolean => f.open && !f.mine && h.verdict === "testing" && !asked.has(h.id);
  return {
    question: (q) => sits(q) && wanted(q),
    hypothesis: (h) => placed(h) && ((!f.open && !f.mine) || wantedUnder.has(h.id) || unasked(h)),
  };
}
