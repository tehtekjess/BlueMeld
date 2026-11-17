// Version queries for the Intel version pages (backend: reports/router.py, the /versions routes).
import { keepPreviousData, useQuery, type UseQueryResult } from "@tanstack/react-query";
import { api, qs } from "@shared/api";
import type { Keyframes, Version, VersionDetail } from "@shared/types";
import { ik } from "../keys";

/** Versions forwarded to Management, filtered by workspace and actor ("" for any); the last list
 * stays while the next loads. */
export function useVersions(ws: string, actor: string): UseQueryResult<Version[]> {
  return useQuery({
    queryKey: ik.versions(ws, actor),
    queryFn: () => api.get<Version[]>(`/versions${qs({ workspace_id: ws, actor_id: actor })}`),
    placeholderData: keepPreviousData,
  });
}

/** One version with its snapshot, history and Management's comments. */
export function useVersionDetail(vid: string): UseQueryResult<VersionDetail> {
  return useQuery({
    queryKey: ik.version(vid),
    queryFn: () => api.get<VersionDetail>(`/versions/${vid}`),
  });
}

/** The version's replay, compiled as Management sees it. */
export function fetchVersionReplay(id: string): Promise<Keyframes> {
  return api.get<Keyframes>(`/versions/${id}/replay`);
}

/** Whether the Intel lead may recall a version in this state. */
export function isRecallable(state: Version["state"]): boolean {
  return state === "pending" || state === "accepted";
}
