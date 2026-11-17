// Bulletin queries and writes for the Intel bulletin pages (backend: bulletins/router.py, the
// /intel/bulletins routes).
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { api } from "@shared/api";
import type { Bulletin, IntelTTPRow, Technique } from "@shared/types";
import type { IocRow } from "../iocs/data";
import { ik } from "../keys";
import type { BulletinBody } from "./form";

/** Every pipeline status past submission: the reports a bulletin may be composed from. */
const PAST_SUBMISSION = "accepted,with_management,external_review,intel_review,submitted";
const TECHNIQUES_STALE_MS = 300_000;

/** Every bulletin the Intel cell has drafted, scheduled or published. */
export function useBulletins(): UseQueryResult<Bulletin[]> {
  return useQuery({ queryKey: ik.bulletins, queryFn: () => api.get<Bulletin[]>("/intel/bulletins") });
}

/** One bulletin; nothing loads for a new one (no id). */
export function useBulletin(bid: string | undefined): UseQueryResult<Bulletin> {
  return useQuery({
    queryKey: ik.bulletin(bid),
    queryFn: () => api.get<Bulletin>(`/intel/bulletins/${bid}`),
    enabled: !!bid,
  });
}

/** TTP reports in the given statuses (a comma-separated list), to prefill a draft from. */
export function useReleasableReports(scope: string): UseQueryResult<IntelTTPRow[]> {
  return useQuery({
    queryKey: ik.releasable(scope),
    queryFn: () => api.get<IntelTTPRow[]>(`/intel/ttp-reports?status=${scope}`),
  });
}

/** Every report past submission, to pick a draft's sources from; loads only when `enabled`. */
export function useSourceReports(enabled: boolean): UseQueryResult<IntelTTPRow[]> {
  return useQuery({
    queryKey: ik.releasable("sources"),
    queryFn: () => api.get<IntelTTPRow[]>(`/intel/ttp-reports?status=${PAST_SUBMISSION}`),
    enabled,
  });
}

/** ATT&CK techniques matching a search; loads only when `enabled`. */
export function useTechniqueSearch(search: string, enabled: boolean): UseQueryResult<Technique[]> {
  return useQuery({
    queryKey: ik.techniques(search),
    queryFn: () => api.get<Technique[]>(`/techniques?q=${encodeURIComponent(search)}`),
    enabled,
  });
}

/** Every ATT&CK technique, for names of the IDs already chosen. */
export function useAllTechniques(): UseQueryResult<Technique[]> {
  return useQuery({
    queryKey: ik.techniques(""),
    queryFn: () => api.get<Technique[]>("/techniques"),
    staleTime: TECHNIQUES_STALE_MS,
  });
}

/** The values the Intel cell decided are not IOCs, for the composer's warning; loads only when `enabled`. */
export function useRejectedIocs(enabled: boolean): UseQueryResult<IocRow[]> {
  return useQuery({
    queryKey: ik.iocs("no"),
    queryFn: () => api.get<IocRow[]>("/intel/iocs?state=no"),
    enabled,
  });
}

/** A draft prefilled with the reports' techniques and confirmed IOCs. */
export function draftFromReports(ttpReportIds: string[]): Promise<Bulletin> {
  return api.post<Bulletin>("/intel/bulletins/from-ttp-reports", { ttp_report_ids: ttpReportIds });
}

/** Create a draft. */
export function createBulletin(body: BulletinBody): Promise<Bulletin> {
  return api.post<Bulletin>("/intel/bulletins", body);
}

/** Save a draft's edits. */
export function updateBulletin(bid: string, body: BulletinBody): Promise<Bulletin> {
  return api.patch<Bulletin>(`/intel/bulletins/${bid}`, body);
}

/** Publish now, or schedule for `when` (an ISO time). */
export function publishBulletin(bid: string, when: string | null): Promise<Bulletin> {
  return api.post<Bulletin>(`/intel/bulletins/${bid}/publish`, when ? { scheduled_for: when } : {});
}

/** Delete a draft. */
export function deleteBulletin(bid: string): Promise<unknown> {
  return api.del(`/intel/bulletins/${bid}`);
}
