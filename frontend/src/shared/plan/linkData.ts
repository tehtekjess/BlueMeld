// The links between a team's questions and the investigations that work them: loading them and changing them (SPEC
// 2.21). Their queries sit under the plan's own key, so the plan's live messages reload them.
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { api } from "../api";
import type { BoardPlan, PlanInvestigation, PlanQuestion } from "../types";
import { useReloading, type PlanKey } from "./data";
import type { LinkChange } from "./useLinkPicks";

/** The query key of what investigations show of the plan, under the plan's own key: all of them, or one. */
export function boardPlanKey(planKey: PlanKey, invId?: string): PlanKey {
  return [...planKey, "board", ...(invId === undefined ? [] : [invId])];
}

/** The questions an investigation serves: for its team and the Intel cell. */
export function useBoardPlan(planKey: PlanKey, invId: string): UseQueryResult<BoardPlan> {
  return useQuery({
    queryKey: boardPlanKey(planKey, invId),
    queryFn: () => api.get<BoardPlan>(`/investigations/${invId}/plan`),
  });
}

/** The team's investigations that a question can be linked to, the newest first. */
export function useLinkable(planKey: PlanKey, wsId: string): UseQueryResult<PlanInvestigation[]> {
  return useQuery({
    queryKey: [...planKey, "investigations"],
    queryFn: () => api.get<PlanInvestigation[]>(`/workspaces/${wsId}/plan/investigations`),
  });
}

/** Changing the links, from either side; each reloads the plan once it is saved or refused. */
export interface LinkChanges {
  /** Link a question to investigations, and unlink it from others. */
  ofQuestion: (id: string, change: LinkChange) => Promise<PlanQuestion>;
  /** Link an investigation to questions, and unlink it from others. */
  ofBoard: (invId: string, change: LinkChange) => Promise<BoardPlan>;
}

/** Changing the links of the plan whose query is under `planKey`. */
export function useLinkChanges(planKey: PlanKey, wsId: string): LinkChanges {
  const reload = useReloading(planKey);
  return {
    ofQuestion: (id, change) =>
      reload(api.put<PlanQuestion>(`/workspaces/${wsId}/plan/questions/${id}/investigations`, change)),
    ofBoard: (invId, change) => reload(api.put<BoardPlan>(`/investigations/${invId}/plan`, change)),
  };
}
