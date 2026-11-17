// Queries and writes behind the Intel board reader (a team's board, read-only, plus Intel notes).
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { api } from "@shared/api";
import type { ActionRequest, BoardHeader, Investigation, Keyframes } from "@shared/types";
import { ik } from "../keys";

/** The board's header: the investigation, its workspace, members, links and hypothesis. */
export function useBoardHeader(id: string): UseQueryResult<BoardHeader> {
  return useQuery({
    queryKey: ik.boardPart(id, "header"),
    queryFn: () => api.get<BoardHeader>(`/investigations/${id}`),
  });
}

/** The board's action requests. */
export function useBoardActions(id: string): UseQueryResult<ActionRequest[]> {
  return useQuery({
    queryKey: ik.boardPart(id, "actions"),
    queryFn: () => api.get<ActionRequest[]>(`/investigations/${id}/action-requests`),
  });
}

/** Every board in one workspace (the merge target picker). */
export function useWorkspaceBoards(workspaceId: string): UseQueryResult<Investigation[]> {
  return useQuery({
    queryKey: ik.workspaceInvestigations(workspaceId),
    queryFn: () => api.get<Investigation[]>(`/intel/investigations?workspace_id=${workspaceId}`),
  });
}

/** A new Intel note on the board, optionally a reply and anchored to a TTP report. */
export interface IntelNote {
  body: string;
  reply_to_id: string | null;
  ttp_report_id: string | null;
}

/** Post an Intel note to a board. */
export function postIntelNote(invId: string, note: IntelNote): Promise<unknown> {
  return api.post(`/intel/investigations/${invId}/cards`, note);
}

/** Merge a board into another of its workspace's boards, as a duplicate. */
export function mergeBoard(invId: string, intoId: string, note: string): Promise<unknown> {
  return api.post(`/intel/investigations/${invId}/merge`, { into_id: intoId, note });
}

/** The board's draft replay, compiled as it stands. */
export function fetchBoardReplay(invId: string): Promise<Keyframes> {
  return api.get<Keyframes>(`/investigations/${invId}/replay`);
}
