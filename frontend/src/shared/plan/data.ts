// A team's plan, its top: loading it and changing it (SPEC 2.21). The area that shows it gives the query key, under
// its own prefix (`qk.plan(ws)`, `ik.plan(ws)`, `mk.plan(ws)`), so its live topic reloads it.
import { useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { api } from "../api";
import type { KnownKind, PlanKnown, PlansWaiting, PlanTheory, PlanTop } from "../types";

export type PlanKey = readonly string[];

/** What waits for approval on the teams' plans, by kind: for Management and the Intel cell, who decide. */
export function usePlansWaiting(key: PlanKey): UseQueryResult<PlansWaiting> {
  return useQuery({ queryKey: key, queryFn: () => api.get<PlansWaiting>("/plans/waiting") });
}

/** The teams (by id) with something waiting on their plan, each once however many kinds of thing wait there. */
export function teamsWaiting(waiting: PlansWaiting | undefined): ReadonlySet<string> {
  return new Set(waiting ? [...waiting.theory, ...waiting.hypotheses, ...waiting.questions] : []);
}

/** The team's working theory, the change waiting for approval, and what it knows. */
export function usePlanTop(key: PlanKey, wsId: string): UseQueryResult<PlanTop> {
  return useQuery({ queryKey: key, queryFn: () => api.get<PlanTop>(`/workspaces/${wsId}/plan`) });
}

/** The working theory and its earlier versions, newest first, once they are asked for. */
export function useTheoryVersions(key: PlanKey, wsId: string, enabled: boolean): UseQueryResult<PlanTheory[]> {
  return useQuery({
    queryKey: [...key, "versions"],
    queryFn: () => api.get<PlanTheory[]>(`/workspaces/${wsId}/plan/theory/versions`),
    enabled,
  });
}

/** What a fact or assumption can be changed to. */
export interface KnownPatch {
  text?: string;
  source?: string;
  ruled_out?: boolean;
}

/** The changes to the top of a team's plan, each reloading it once it is saved or refused. */
export interface PlanChanges {
  /** Write the working theory: directly for Management and the Intel cell, as a suggestion for anyone else. */
  writeTheory: (text: string) => Promise<PlanTheory>;
  approve: () => Promise<PlanTheory>;
  decline: () => Promise<unknown>;
  /** Withdraw the change one suggested. */
  withdraw: () => Promise<unknown>;
  addKnown: (kind: KnownKind, text: string, source?: string) => Promise<PlanKnown>;
  editKnown: (id: string, patch: KnownPatch) => Promise<PlanKnown>;
  removeKnown: (id: string) => Promise<unknown>;
}

/** Wraps a save so that everything under `key` reloads once it is saved or refused. */
export function useReloading(key: PlanKey): <T>(saved: Promise<T>) => Promise<T> {
  const client = useQueryClient();
  return async (saved) => {
    try {
      return await saved;
    } finally {
      await client.invalidateQueries({ queryKey: key });
    }
  };
}

/** Changing the top of the plan whose query is under `key`. */
export function usePlanChanges(key: PlanKey, wsId: string): PlanChanges {
  const base = `/workspaces/${wsId}/plan`;
  const reload = useReloading(key);
  return {
    writeTheory: (text) => reload(api.put<PlanTheory>(`${base}/theory`, { text })),
    approve: () => reload(api.post<PlanTheory>(`${base}/theory/suggestion/approve`, {})),
    decline: () => reload(api.post(`${base}/theory/suggestion/decline`, {})),
    withdraw: () => reload(api.post(`${base}/theory/suggestion/withdraw`, {})),
    addKnown: (kind, text, source = "") => reload(api.post<PlanKnown>(`${base}/known`, { kind, text, source })),
    editKnown: (id, patch) => reload(api.patch<PlanKnown>(`${base}/known/${id}`, patch)),
    removeKnown: (id) => reload(api.del(`${base}/known/${id}`)),
  };
}
