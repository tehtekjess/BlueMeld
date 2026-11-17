// COP queries (backend: cop/router.py, environment uploads) and the list of pending diagram uploads.
import { useCallback, useState } from "react";
import { useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { api } from "@shared/api";
import type { CopLinkCandidate, CopRelease, CopSystem, MapData } from "@shared/types";
import { ik, INTEL_STORAGE } from "../keys";
import { isWorking, type UploadRow } from "./proposal";

/** How often an upload is polled while the map agent reads it. */
const UPLOAD_POLL_MS = 3000;

/** The COP map: systems, edges, subnets and actor lines (GET /cop/map). */
export function useCopMap(): UseQueryResult<MapData> {
  return useQuery({ queryKey: ik.copMap, queryFn: () => api.get<MapData>("/cop/map") });
}

/** Team systems to link to the COP, and values to promote into it. */
export function useCopLinkCandidates(): UseQueryResult<CopLinkCandidate[]> {
  return useQuery({
    queryKey: ik.copLinkCandidates,
    queryFn: () => api.get<CopLinkCandidate[]>("/cop/link-candidates"),
  });
}

/** The COP's systems with their identifiers and linked team systems. */
export function useCopSystems(): UseQueryResult<CopSystem[]> {
  return useQuery({ queryKey: ik.copSystems, queryFn: () => api.get<CopSystem[]>("/cop/systems") });
}

/** The COP releases, newest first. */
export function useCopReleases(): UseQueryResult<CopRelease[]> {
  return useQuery({ queryKey: ik.copReleases, queryFn: () => api.get<CopRelease[]>("/cop/releases") });
}

/** One release with its snapshot. */
export function useCopRelease(id: string): UseQueryResult<CopRelease> {
  return useQuery({ queryKey: ik.copRelease(id), queryFn: () => api.get<CopRelease>(`/cop/releases/${id}`) });
}

/** Polls one upload while the map agent works; the "intel" live topic also refreshes it when the
 * agent finishes. */
export function useUpload(id: string): UseQueryResult<UploadRow> {
  return useQuery({
    queryKey: ik.copUpload(id),
    queryFn: () => api.get<UploadRow>(`/environment/uploads/${id}`),
    refetchInterval: (q) => (q.state.data && isWorking(q.state.data.status) ? UPLOAD_POLL_MS : false),
  });
}

/** Refetch everything the COP pages show. */
export function useRefreshCop(): () => void {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ik.cop });
  };
}

// Pending diagram uploads survive a reload so the review can be reopened.
function loadPending(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(INTEL_STORAGE.pendingUploads) || "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function savePending(ids: string[]): void {
  try {
    localStorage.setItem(INTEL_STORAGE.pendingUploads, JSON.stringify(ids));
  } catch {
    /* storage unavailable: the list lasts for this page only */
  }
}

/** Diagram uploads still waiting for a decision, newest first. */
export interface PendingUploadList {
  ids: string[];
  /** Put the upload at the top of the list. */
  remember: (id: string) => void;
  forget: (id: string) => void;
}

/** The pending diagram uploads, kept in browser storage. `remember` and `forget` are stable. */
export function usePendingUploads(): PendingUploadList {
  const [ids, setIds] = useState<string[]>(loadPending);
  const remember = useCallback((id: string) => {
    setIds((prev) => {
      const next = [id, ...prev.filter((x) => x !== id)];
      savePending(next);
      return next;
    });
  }, []);
  const forget = useCallback((id: string) => {
    setIds((prev) => {
      const next = prev.filter((x) => x !== id);
      savePending(next);
      return next;
    });
  }, []);
  return { ids, remember, forget };
}
