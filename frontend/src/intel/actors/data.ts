// Threat-actor queries and writes for the Intel actor pages (backend: ttp/router.py, the
// /threat-actors and /intel/threat-actors routes).
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { api } from "@shared/api";
import type { ActorProfile, ActorReplay, BriefVersion, ThreatActor } from "@shared/types";
import { ik } from "../keys";

/** The body of POST /threat-actors and PATCH /threat-actors/{id}. The default actor keeps its
 * name and kind, so they are sent only for the others. */
export interface ActorBody {
  aliases: string[];
  description: string;
  attack_group_id: string | null;
  name?: string;
  kind?: string;
}

/** The live brief as saved (PUT /intel/threat-actors/{id}/brief). */
export interface SavedBrief {
  text: string;
  tlp: string;
  updated_at: string;
}

/** One actor: its reports, live brief, published briefs and summary. */
export function useActorProfile(id: string): UseQueryResult<ActorProfile> {
  return useQuery({ queryKey: ik.actor(id), queryFn: () => api.get<ActorProfile>(`/threat-actors/${id}`) });
}

/** One published (immutable) brief, with the versions it carried. */
export function useBriefVersion(id: string): UseQueryResult<BriefVersion> {
  return useQuery({
    queryKey: ik.briefVersion(id),
    queryFn: () => api.get<BriefVersion>(`/actor-brief-versions/${id}`),
  });
}

/** The actor replay from accepted versions; `includePending` adds the ones awaiting a decision. */
export function useActorReplay(actorId: string, includePending: boolean): UseQueryResult<ActorReplay> {
  return useQuery({
    queryKey: ik.actorReplay(actorId, includePending),
    queryFn: () =>
      api.get<ActorReplay>(`/threat-actors/${actorId}/replay${includePending ? "?include_pending=true" : ""}`),
  });
}

/** The replay a published brief was released with. */
export function fetchBriefReplay(briefVersionId: string): Promise<ActorReplay> {
  return api.get<ActorReplay>(`/actor-brief-versions/${briefVersionId}/replay`);
}

/** Accept a team's proposed actor into the catalog. */
export function curateActor(actorId: string): Promise<unknown> {
  return api.patch(`/threat-actors/${actorId}`, { curation: "curated" });
}

/** Create an actor, or update `actor` when given. */
export function saveActor(actor: ThreatActor | undefined, body: ActorBody): Promise<ThreatActor> {
  return actor
    ? api.patch<ThreatActor>(`/threat-actors/${actor.id}`, body)
    : api.post<ThreatActor>("/threat-actors", body);
}

/** Fold `actorId` into `intoId`; resolves to the surviving actor. */
export function mergeActor(actorId: string, intoId: string): Promise<ThreatActor> {
  return api.post<ThreatActor>(`/threat-actors/${actorId}/merge`, { into_id: intoId });
}

/** Save the live brief (any Intel analyst). */
export function saveBrief(actorId: string, text: string, tlp: string): Promise<SavedBrief> {
  return api.put<SavedBrief>(`/intel/threat-actors/${actorId}/brief`, { brief_text: text, brief_tlp: tlp });
}

/** Publish the brief as an immutable version for Management (Intel lead). */
/** Publish the saved brief as the next version; `shareWithTeams` lets the teams read its text and techniques too. */
export function publishBrief(
  actorId: string,
  changeNote: string,
  tlp: string,
  shareWithTeams = false,
): Promise<BriefVersion> {
  return api.post<BriefVersion>(`/intel/threat-actors/${actorId}/brief/publish`, {
    change_note: changeNote,
    tlp,
    share_with_teams: shareWithTeams,
  });
}
