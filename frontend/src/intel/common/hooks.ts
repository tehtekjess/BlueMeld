// Data hooks shared by the Intel pages.
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { api } from "@shared/api";
import { useMe } from "@shared/auth";
import type { ThreatActor, Workspace } from "@shared/types";
import { ik } from "../keys";

const WORKSPACES_STALE_MS = 60_000;
const ACTORS_STALE_MS = 30_000;

/** Whether the signed-in user is the Intel lead. */
export function useIsLead(): boolean {
  return useMe().org_roles.includes("intel_lead");
}

/** The organization's workspaces and a name lookup. */
export interface Workspaces {
  /** The workspaces; empty until they load (or when they fail: a picker reads `query` to say so). */
  list: Workspace[];
  /** The workspace's name; "" for an empty or unknown id. */
  name: (id: string | null | undefined) => string;
  /** The query behind `list`, for a picker to show it loading or failed rather than empty. */
  query: UseQueryResult<Workspace[]>;
}

/** The organization's workspaces (GET /workspaces). */
export function useWorkspaces(): Workspaces {
  const q = useQuery({
    queryKey: ik.workspaces,
    queryFn: () => api.get<Workspace[]>("/workspaces"),
    staleTime: WORKSPACES_STALE_MS,
  });
  const byId = new Map((q.data ?? []).map((w) => [w.id, w.name]));
  return { list: q.data ?? [], name: (id) => (id ? (byId.get(id) ?? "") : ""), query: q };
}

/** The org's actor catalog (curated + proposed), as the Intel cell sees it. */
export function useActors(): UseQueryResult<ThreatActor[]> {
  return useQuery({
    queryKey: ik.actors,
    queryFn: () => api.get<ThreatActor[]>("/threat-actors"),
    staleTime: ACTORS_STALE_MS,
  });
}
