// Intel library queries and writes (backend: the /intel/question-bank, /intel/data-sources,
// /intel/canned-questions and /intel/coach-controls routes).
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { api } from "@shared/api";
import { ik } from "../keys";

/** One value of a library row. */
export type LibraryValue = string | number | boolean | null;
/** One row of a library list (a question, a data source, a canned question). */
export type LibraryRow = Record<string, LibraryValue>;

/** The coach's state and its output guard's recent hits (GET /intel/coach-controls). */
export interface CoachControlsData {
  paused: boolean;
  mode: string;
  model_policy: string;
  by_status: Record<string, number>;
  guard_hits: {
    investigation_id: string;
    trigger: string;
    mode: string;
    hits: { rule: string; detail?: string; match?: string }[];
    status: string;
    at: string;
  }[];
}

/** One library list; `path` is its API path. */
export function useLibrary(path: string): UseQueryResult<LibraryRow[]> {
  return useQuery({ queryKey: ik.library(path), queryFn: () => api.get<LibraryRow[]>(path) });
}

/** Replace a library list; returns the stored rows. */
export function saveLibrary(path: string, items: LibraryRow[]): Promise<LibraryRow[]> {
  return api.put<LibraryRow[]>(path, { items });
}

/** The coach's state and guard hits. */
export function useCoachControls(): UseQueryResult<CoachControlsData> {
  return useQuery({
    queryKey: ik.coachControls,
    queryFn: () => api.get<CoachControlsData>("/intel/coach-controls"),
  });
}

/** Pause or resume the coach for every workspace. */
export function setCoachPaused({ paused }: { paused: boolean }): Promise<unknown> {
  return api.post("/intel/coach-controls/pause", { paused });
}
