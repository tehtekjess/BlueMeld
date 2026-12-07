// Management queries (backend: reports/router.py, ttp/router.py, cop/router.py, actions, bulletins).
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { ApiError, api, qs } from "@shared/api";
import type {
  ActionRequest,
  ActorProfile,
  ActorReplay,
  BriefVersion,
  Bulletin,
  CopRelease,
  Keyframes,
  ManagementDashboard,
  ManagementBoard,
  ManagementInvestigation,
  MapData,
  ThreatActor,
  Version,
  VersionDetail,
} from "@shared/types";

const HTTP_NOT_FOUND = 404;

/** How long an actor replay stays fresh: it changes only when a report is accepted. */
const ACTOR_REPLAY_STALE_MS = 60_000;

export const mk = {
  all: ["mgmt"] as const,
  dashboard: ["mgmt", "dashboard"] as const,
  requirements: ["mgmt", "requirements"] as const,
  /** The top of a team's plan (SPEC 2.21). */
  plan: (ws: string) => ["mgmt", "plan", ws] as const,
  /** The teams whose working theory has a change waiting for approval. */
  plansWaiting: ["mgmt", "plans", "waiting"] as const,
  versions: (state: string, actor?: string) => ["mgmt", "versions", state, actor || ""] as const,
  version: (id: string | undefined) => ["mgmt", "version", id] as const,
  inv: (id: string | undefined) => ["mgmt", "inv", id] as const,
  boards: (state: string) => ["mgmt", "boards", state] as const,
  actors: ["mgmt", "actors"] as const,
  actor: (id: string | undefined) => ["mgmt", "actor", id] as const,
  brief: (id: string | undefined) => ["mgmt", "brief", id] as const,
};

export function useDashboard(): UseQueryResult<ManagementDashboard> {
  return useQuery({ queryKey: mk.dashboard, queryFn: () => api.get<ManagementDashboard>("/management/dashboard") });
}

/** How often the board list refreshes: no live message tells Management that a team opened or closed a board. */
const BOARDS_POLL_MS = 30_000;

/** The boards Management may open live, in a state (open, closed, all): every board of the organization when it
 * reads boards live, else those its reports rely on. Each row carries its team's name. */
export function useBoards(state: string): UseQueryResult<ManagementBoard[]> {
  return useQuery({
    queryKey: mk.boards(state),
    queryFn: () => api.get<ManagementBoard[]>(`/management/investigations${qs({ state })}`),
    refetchInterval: BOARDS_POLL_MS,
  });
}

export function useVersions(state: string, actorId?: string): UseQueryResult<Version[]> {
  return useQuery({
    queryKey: mk.versions(state, actorId),
    queryFn: () => api.get<Version[]>(`/management/versions${qs({ state, actor_id: actorId })}`),
  });
}

export function useVersion(id: string | undefined): UseQueryResult<VersionDetail> {
  return useQuery({
    queryKey: mk.version(id),
    queryFn: () => api.get<VersionDetail>(`/management/versions/${id}`),
    enabled: !!id,
    retry: false,
  });
}

export function fetchReplay(id: string): Promise<Keyframes> {
  return api.get<Keyframes>(`/management/versions/${id}/replay`);
}

/** The live investigation, read-only. The page also subscribes to the board's own live topic
 * (`inv:{id}`), which the server allows Management through the live-view check. */
export function useLiveInvestigation(id: string | undefined): UseQueryResult<ManagementInvestigation> {
  return useQuery({
    queryKey: mk.inv(id),
    queryFn: () => api.get<ManagementInvestigation>(`/management/investigations/${id}`),
    enabled: !!id,
    retry: false,
  });
}

// The actor routes are shared with Intel and the teams; `view=management` asks for what Management
// alone sees, so a user who also holds the Intel role still gets the Management shape here.
const MGMT_VIEW = { view: "management" };

export function useActors(): UseQueryResult<ThreatActor[]> {
  return useQuery({ queryKey: mk.actors, queryFn: () => api.get<ThreatActor[]>(`/threat-actors${qs(MGMT_VIEW)}`) });
}

export function useActor(id: string | undefined): UseQueryResult<ActorProfile> {
  return useQuery({
    queryKey: mk.actor(id),
    queryFn: () => api.get<ActorProfile>(`/threat-actors/${id}${qs(MGMT_VIEW)}`),
    enabled: !!id,
    retry: false,
  });
}

export function useBrief(id: string | undefined): UseQueryResult<BriefVersion> {
  return useQuery({
    queryKey: mk.brief(id),
    queryFn: () => api.get<BriefVersion>(`/actor-brief-versions/${id}`),
    enabled: !!id,
    retry: false,
  });
}

export function useActorReplay(id: string, includePending: boolean, enabled = true): UseQueryResult<ActorReplay> {
  return useQuery({
    queryKey: ["mgmt", "actor-replay", id, includePending],
    queryFn: () =>
      api.get<ActorReplay>(
        `/threat-actors/${id}/replay${qs({ include_pending: includePending || undefined, ...MGMT_VIEW })}`,
      ),
    enabled,
    staleTime: ACTOR_REPLAY_STALE_MS,
  });
}

/** A detail query the server refused as not found (or not visible): the page says "not available"
 * rather than showing a load error. */
export const isNotFound = (e: unknown): boolean => e instanceof ApiError && e.status === HTTP_NOT_FOUND;

export function useBriefReplay(id: string, enabled = true): UseQueryResult<ActorReplay> {
  return useQuery({
    queryKey: ["mgmt", "brief-replay", id],
    queryFn: () => api.get<ActorReplay>(`/actor-brief-versions/${id}/replay`),
    enabled,
    staleTime: Infinity,
  });
}

export function useCopMap(): UseQueryResult<MapData> {
  return useQuery({ queryKey: ["mgmt", "cop", "map"], queryFn: () => api.get<MapData>("/cop/map") });
}

export function useCopReleases(): UseQueryResult<CopRelease[]> {
  return useQuery({ queryKey: ["mgmt", "cop", "releases"], queryFn: () => api.get<CopRelease[]>("/cop/releases") });
}

export function useActionRequests(status: string): UseQueryResult<ActionRequest[]> {
  return useQuery({
    queryKey: ["mgmt", "actions", status],
    queryFn: () => api.get<ActionRequest[]>(`/management/action-requests${qs({ status })}`),
  });
}

export function useBulletins(): UseQueryResult<Bulletin[]> {
  return useQuery({ queryKey: ["mgmt", "bulletins"], queryFn: () => api.get<Bulletin[]>("/management/bulletins") });
}

/** Everything this user has acknowledged, as "type:id" keys (version, bulletin, brief). */
export function useAcks(): UseQueryResult<Set<string>> {
  return useQuery({
    queryKey: ["mgmt", "acks"],
    queryFn: async () =>
      new Set(
        (await api.get<{ target_type: string; target_id: string }[]>("/management/acknowledgements")).map(
          (a) => `${a.target_type}:${a.target_id}`,
        ),
      ),
  });
}

/** Inline URL of an evidence image (thumbnails in replays and request cards). */
export const evidenceThumb = (id: string): string => `/v1/evidence/${id}/download?inline=true`;
