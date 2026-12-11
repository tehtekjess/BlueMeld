// The coach on a team's plan (SPEC 5): the person's coach there and their runs, and asking it for a review or a
// question. Its query sits under the plan's own key; no live message says that a run has been answered, so the panel
// asks again every 2 seconds while one of the person's runs is queued.
import { useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { api } from "../api";
import type { PlanCoach, PlanCoachRun } from "../types";
import type { PlanKey } from "./data";

/** How often the panel asks again while one of the person's runs waits for a model. */
export const QUEUED_POLL_MS = 2_000;

/** The query key of the person's coach on the plan whose query is under `planKey`. */
export function planCoachKey(planKey: PlanKey): PlanKey {
  return [...planKey, "coach"];
}

/** Whether one of the person's runs is still waiting for a model. */
export function waitsForModel(coach: PlanCoach | undefined): boolean {
  return coach?.runs.some((r) => r.status === "queued") ?? false;
}

/** The person's coach on the team's plan, read again every `QUEUED_POLL_MS` while a run of theirs is queued. */
export function usePlanCoach(planKey: PlanKey, wsId: string): UseQueryResult<PlanCoach> {
  return useQuery({
    queryKey: planCoachKey(planKey),
    queryFn: () => api.get<PlanCoach>(`/workspaces/${wsId}/plan/coach`),
    refetchInterval: (q) => (waitsForModel(q.state.data) ? QUEUED_POLL_MS : false),
  });
}

/** Asking the coach on a plan; each reloads the person's coach there once it is asked or refused. */
export interface CoachRequests {
  /** Review the plan: the checks at once, and a model's observations once it has answered. */
  review: () => Promise<PlanCoachRun>;
  /** Ask the coach a question about the plan, for a model to answer. */
  ask: (question: string) => Promise<PlanCoachRun>;
}

/** Asking the coach on the plan whose query is under `planKey`. */
export function useCoachRequests(planKey: PlanKey, wsId: string): CoachRequests {
  const client = useQueryClient();
  const base = `/workspaces/${wsId}/plan/coach`;
  const reload = async (asked: Promise<PlanCoachRun>): Promise<PlanCoachRun> => {
    try {
      return await asked;
    } finally {
      await client.invalidateQueries({ queryKey: planCoachKey(planKey) });
    }
  };
  return {
    review: () => reload(api.post<PlanCoachRun>(`${base}/review`, {})),
    ask: (question) => reload(api.post<PlanCoachRun>(`${base}/ask`, { question })),
  };
}
