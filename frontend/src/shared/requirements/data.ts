import { useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { api } from "@shared/api";
import type {
  PlanRequirements,
  Requirement,
  RequirementDetail,
  RequirementStatus,
  SuggestedRequirement,
  TeamRequirement,
} from "@shared/types";

/** The query key of the requirements list in a bundle (`ik.requirements`, `mk.requirements`, `qk.requirements`):
 * under the bundle's own prefix, so its live topic reloads them. One requirement's key extends it, as do the
 * suggestions' and a team plan's, so every change reloads them all. */
export type RequirementsKey = readonly string[];

/** The organization's requirements, whole (Management and the Intel cell). */
export function useRequirements(listKey: RequirementsKey): UseQueryResult<Requirement[]> {
  return useQuery({ queryKey: listKey, queryFn: () => api.get<Requirement[]>("/requirements") });
}

/** The requirements as a team reads them: what each asks and where it stands. */
export function useTeamRequirements(listKey: RequirementsKey): UseQueryResult<TeamRequirement[]> {
  return useQuery({ queryKey: listKey, queryFn: () => api.get<TeamRequirement[]>("/requirements") });
}

/** The suggestions waiting for Management's approval, oldest first. */
export function useSuggestions(listKey: RequirementsKey): UseQueryResult<SuggestedRequirement[]> {
  return useQuery({
    queryKey: [...listKey, "suggestions"],
    queryFn: () => api.get<SuggestedRequirement[]>("/requirements/suggestions"),
  });
}

/** The requirements as one team's plan shows them: why each matters, its answers, and the suggestions waiting. */
export function usePlanRequirements(listKey: RequirementsKey, wsId: string): UseQueryResult<PlanRequirements> {
  return useQuery({
    queryKey: [...listKey, "plan", wsId],
    queryFn: () => api.get<PlanRequirements>(`/workspaces/${wsId}/plan/requirements`),
  });
}

/** Each requirement's place and text ("2. Is the actor still active?"), by id, for naming the requirement a
 * question is filed under; undefined for none, or for one not loaded. */
export function useRequirementNames(listKey: RequirementsKey): (id: string | null) => string | undefined {
  const q = useTeamRequirements(listKey);
  const live = (q.data ?? []).filter((r) => r.status !== "closed");
  return (id) => {
    if (!id) return undefined;
    const i = live.findIndex((r) => r.id === id);
    const r = live[i] ?? q.data?.find((x) => x.id === id);
    if (!r) return undefined;
    return r.status === "closed" ? r.text : `${i + 1}. ${r.text}`;
  };
}

/** A requirement with its answers and the questions filed under it. */
export function useRequirement(listKey: RequirementsKey, id: string): UseQueryResult<RequirementDetail> {
  return useQuery({
    queryKey: [...listKey, id],
    queryFn: () => api.get<RequirementDetail>(`/requirements/${id}`),
  });
}

/** What a requirement's text and reason are set to. */
export interface RequirementText {
  text: string;
  why: string;
}

/** An answer as it is sent: for the incident, or for the team `workspace_id` names. */
export interface AnswerInput {
  text: string;
  confidence: string;
  workspace_id?: string | null;
}

/** The changes to the requirements, each reloading them (and any one open) once it is saved or refused. */
export interface RequirementChanges {
  /** Management's adds one to the list; anyone else's is a suggestion (its status says which). */
  add: (r: RequirementText) => Promise<Requirement>;
  edit: (id: string, r: RequirementText) => Promise<Requirement>;
  setStatus: (id: string, status: Exclude<RequirementStatus, "answered">) => Promise<Requirement>;
  /** Move a requirement one place up (-1) or down (1) among those not closed. */
  move: (id: string, by: -1 | 1) => Promise<void>;
  answer: (id: string, a: AnswerInput) => Promise<Requirement>;
  /** Management approves a suggestion onto the list, or declines it. */
  approve: (id: string) => Promise<Requirement>;
  decline: (id: string) => Promise<unknown>;
  /** Whoever suggested it takes it back. */
  withdraw: (id: string) => Promise<unknown>;
}

/** The rows with `id` moved `by` places among those not closed (the closed ones stay after them); the same rows when
 * it can't move that way. */
export function moved<R extends { id: string; status: RequirementStatus }>(
  rows: readonly R[],
  id: string,
  by: number,
): R[] {
  const live = rows.filter((r) => r.status !== "closed");
  const from = live.findIndex((r) => r.id === id);
  const to = from + by;
  if (from < 0 || to < 0 || to >= live.length) return [...rows];
  const [row] = live.splice(from, 1);
  if (row) live.splice(to, 0, row);
  return [...live, ...rows.filter((r) => r.status === "closed")];
}

/** Changing the requirements whose list is under `listKey`. */
export function useRequirementChanges(listKey: RequirementsKey): RequirementChanges {
  const client = useQueryClient();
  const reload = async <T>(saved: Promise<T>): Promise<T> => {
    try {
      return await saved;
    } finally {
      await client.invalidateQueries({ queryKey: listKey });
    }
  };
  return {
    add: (r) => reload(api.post<Requirement>("/requirements", r)),
    edit: (id, r) => reload(api.patch<Requirement>(`/requirements/${id}`, r)),
    setStatus: (id, status) => reload(api.patch<Requirement>(`/requirements/${id}`, { status })),
    // from the list as it is now (a move just made shows at once), so quick moves build on each other
    move: async (id, by) => {
      const rows = moved(client.getQueryData<Requirement[]>(listKey) ?? [], id, by);
      client.setQueryData(listKey, rows);
      const ids = rows.filter((r) => r.status !== "closed").map((r) => r.id);
      await reload(api.put("/requirements/order", { ids }));
    },
    answer: (id, a) => reload(api.post<Requirement>(`/requirements/${id}/answer`, a)),
    approve: (id) => reload(api.post<Requirement>(`/requirements/${id}/approve`)),
    decline: (id) => reload(api.post(`/requirements/${id}/decline`)),
    withdraw: (id) => reload(api.post(`/requirements/${id}/withdraw`)),
  };
}
