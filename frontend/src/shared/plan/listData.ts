// What a team's plan lists under its top: loading it and changing it (SPEC 2.21). Its query sits under the plan's own
// key, so the plan's live messages reload it.
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { api } from "../api";
import type { RequirementsKey } from "../requirements/data";
import type { PlanHypothesis, PlanList, PlanQuestion, TechQuestion } from "../types";
import { useReloading, type PlanKey } from "./data";
import type { HypothesisDraft, HypothesisPatch } from "./hypotheses";

/** The team whose plan it is. */
export interface PlanTeam {
  id: string;
  name: string;
}

/** Starting an investigation from a question, or from one of its technical questions: what it is asked in, and the words
 * of the hypothesis the question sits under, if it does. */
export interface StartFrom {
  q: PlanQuestion;
  hypothesis: string | undefined;
  row?: Pick<TechQuestion, "id" | "text">;
}

/** Where a team's plan is loaded from: its own query key, and the requirements', in the area that shows it; and what
 * that area does with the team's investigations. */
export interface PlanSource {
  planKey: PlanKey;
  /** The area's key of the requirements list: a change to the requirements reloads what shows them. */
  listKey: RequirementsKey;
  team: PlanTeam;
  /** The plan's address in the area: "/plan/ws_1". A question's investigation plan is under it. */
  at: string;
  /** An investigation's page there. */
  boardPath: (id: string) => string;
  /** Start one from a question, or a technical question of its; none in an area, or for a reader, that doesn't. */
  onStart?: (from: StartFrom) => void;
}

/** The query key of what a plan lists, under the plan's own key. */
export function planListKey(planKey: PlanKey): PlanKey {
  return [...planKey, "list"];
}

/** The plan's hypotheses, and every tactic with its count of TTP reports. With `pollMs` it is read again that often,
 * for an area no live message reaches when a team files a report. */
export function usePlanList(planKey: PlanKey, wsId: string, pollMs?: number): UseQueryResult<PlanList> {
  return useQuery({
    queryKey: planListKey(planKey),
    queryFn: () => api.get<PlanList>(`/workspaces/${wsId}/plan/list`),
    refetchInterval: pollMs ?? false,
  });
}

/** The changes to which tactics the team expects to find something under, each reloading the plan. */
export interface TacticChanges {
  /** Say that it expects to find nothing under a tactic, and why; or why again. */
  notExpected: (tactic: string, reason: string) => Promise<unknown>;
  /** Take that back. */
  expected: (tactic: string) => Promise<unknown>;
}

/** Changing the tactics of the plan whose query is under `planKey`. */
export function useTacticChanges(planKey: PlanKey, wsId: string): TacticChanges {
  const reload = useReloading(planKey);
  const at = (tactic: string): string => `/workspaces/${wsId}/plan/tactics/${tactic}/not-expected`;
  return {
    notExpected: (tactic, reason) => reload(api.put(at(tactic), { reason })),
    expected: (tactic) => reload(api.del(at(tactic))),
  };
}

/** The changes to a plan's hypotheses, each reloading the plan once it is saved or refused. */
export interface HypothesisChanges {
  /** Added by someone who decides; suggested by anyone else. */
  add: (h: Omit<HypothesisDraft, "verdict">) => Promise<PlanHypothesis>;
  /** Changed by someone who decides; by anyone else, a change suggested (or their own suggestion written again). */
  edit: (id: string, patch: HypothesisPatch) => Promise<PlanHypothesis>;
  /** Approve a suggested hypothesis, or a suggested change, by its own id. */
  approve: (id: string) => Promise<PlanHypothesis>;
  decline: (id: string) => Promise<unknown>;
  /** Whoever suggested it takes it back. */
  withdraw: (id: string) => Promise<unknown>;
  /** Take a hypothesis off the plan, for the whole team. */
  remove: (id: string) => Promise<unknown>;
  /** Set which hypotheses support a requirement. */
  support: (requirementId: string, hypothesisIds: readonly string[]) => Promise<unknown>;
}

/** Changing the hypotheses of the plan whose query is under `planKey`. */
export function useHypothesisChanges(planKey: PlanKey, wsId: string): HypothesisChanges {
  const reload = useReloading(planKey);
  const base = `/workspaces/${wsId}/plan`;
  const one = (id: string): string => `${base}/hypotheses/${id}`;
  return {
    add: (h) => reload(api.post<PlanHypothesis>(`${base}/hypotheses`, h)),
    edit: (id, patch) => reload(api.patch<PlanHypothesis>(one(id), patch)),
    approve: (id) => reload(api.post<PlanHypothesis>(`${one(id)}/approve`, {})),
    decline: (id) => reload(api.post(`${one(id)}/decline`, {})),
    withdraw: (id) => reload(api.post(`${one(id)}/withdraw`, {})),
    remove: (id) => reload(api.del(one(id))),
    support: (requirementId, hypothesisIds) =>
      reload(api.put(`${base}/requirements/${requirementId}/hypotheses`, { hypothesis_ids: hypothesisIds })),
  };
}
