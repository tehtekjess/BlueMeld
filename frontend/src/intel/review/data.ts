// TTP report queries and the Intel cell's writes on a report (backend: reports/router.py, the
// /ttp-reports and /intel/ttp-reports routes).
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { api } from "@shared/api";
import type { Keyframes, TTPReport, Version } from "@shared/types";
import { ik } from "../keys";

/** The PATCH body of the Intel zone: the edited fields only (an empty actor or TLP is sent as null). */
export type ZoneBody = Record<string, string | null>;

/** One TTP report as the Intel cell sees it. */
export function useTtpReport(id: string): UseQueryResult<TTPReport> {
  return useQuery({ queryKey: ik.ttp(id), queryFn: () => api.get<TTPReport>(`/ttp-reports/${id}`) });
}

/** The versions a report has been forwarded as, newest first. */
export function useTtpVersions(ttpId: string): UseQueryResult<Version[]> {
  return useQuery({
    queryKey: ik.ttpVersions(ttpId),
    queryFn: () => api.get<Version[]>(`/ttp-reports/${ttpId}/versions`),
  });
}

/** The report's replay in context on its team's map (the draft, not a version). */
export function fetchReportReplay(id: string): Promise<Keyframes> {
  return api.get<Keyframes>(`/ttp-reports/${id}/replay`);
}

/** A version's replay, as Management sees it. */
export function fetchVersionReplay(versionId: string): Promise<Keyframes> {
  return api.get<Keyframes>(`/versions/${versionId}/replay`);
}

/** Claim a submitted report: it moves into Intel review. */
export function claimReport(id: string): Promise<unknown> {
  return api.post(`/intel/ttp-reports/${id}/claim`);
}

/** Save the Intel zone's edited fields; returns the updated report. */
export function saveZone(id: string, body: ZoneBody): Promise<TTPReport> {
  return api.patch<TTPReport>(`/intel/ttp-reports/${id}`, body);
}

/** Post a comment to the team, anchored to the report on its origin board. */
export function postReportComment(id: string, body: string): Promise<unknown> {
  return api.post(`/intel/ttp-reports/${id}/comments`, { body });
}

/** Return the report to the team with feedback and questions. */
export function returnReport(id: string, feedback: string, questions: string[]): Promise<unknown> {
  return api.post(`/intel/ttp-reports/${id}/return`, { feedback, questions });
}

/** Hold the report (or release the hold) with an internal note. */
export function holdReport(id: string, held: boolean, note: string): Promise<unknown> {
  return api.post(`/intel/ttp-reports/${id}/hold`, { held, note });
}

/** What a forward answers: the report after it, and the version it created (into Management, or accepted
 * when the Intel cell is the last stage); null for an external stage. */
export interface ForwardResult {
  ttp_report: TTPReport;
  version: Version | null;
}

/** Forward the report to the next stage; into Management this creates a version. */
export function forwardReport(id: string): Promise<ForwardResult> {
  return api.post<ForwardResult>(`/intel/ttp-reports/${id}/forward`);
}
