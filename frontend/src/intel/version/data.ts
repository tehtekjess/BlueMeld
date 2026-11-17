// The version draft of a TTP report and the Intel lead's writes on it (backend: reports/router.py,
// /intel/ttp-reports/{id}/version-draft and friends).
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { api } from "@shared/api";
import type { Keyframes, VersionDetail, VersionDraft } from "@shared/types";
import { ik } from "../keys";
import type { DraftChanges } from "./draftEdits";

/** The draft of the next version. Its key is kept out of the "intel" key space so live refreshes
 * never clobber unsaved edits, and it is not refetched on window focus for the same reason. */
export function useVersionDraft(ttpId: string): UseQueryResult<VersionDraft> {
  return useQuery({
    queryKey: ik.versionDraft(ttpId),
    queryFn: () => api.get<VersionDraft>(`/intel/ttp-reports/${ttpId}/version-draft`),
    refetchOnWindowFocus: false,
  });
}

/** The previous version, to diff against; nothing loads while there is none. */
export function usePreviousVersion(versionId: string | undefined): UseQueryResult<VersionDetail> {
  return useQuery({
    queryKey: ik.version(versionId),
    queryFn: () => api.get<VersionDetail>(`/versions/${versionId ?? ""}`),
    enabled: !!versionId,
  });
}

/** Save the edited fields of the draft; returns the draft with its check re-run. */
export function saveVersionDraft(ttpId: string, changes: DraftChanges): Promise<VersionDraft> {
  return api.put<VersionDraft>(`/intel/ttp-reports/${ttpId}/version-draft`, changes);
}

/** Waive a stored check item, with the reason that travels with the version. */
export function waiveCheckItem(ttpId: string, gapId: string, reason: string): Promise<unknown> {
  return api.post(`/ttp-reports/${ttpId}/gaps/${gapId}/waive`, { reason });
}

/** The replay compiled from the draft, as Management will see it. */
export function fetchReplayPreview(ttpId: string): Promise<Keyframes> {
  return api.get<Keyframes>(`/intel/ttp-reports/${ttpId}/replay-preview`);
}
