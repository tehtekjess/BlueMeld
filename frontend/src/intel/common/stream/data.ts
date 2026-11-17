// Read-only queries on a live investigation, shared by the TTP review page and the board reader.
// The keys sit under the board's own key, so the board's live topic refreshes them.
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { api } from "@shared/api";
import type { Card, Evidence, InvestigationObservable, TimelineEvent, TTPReportRow } from "@shared/types";
import { ik, type BoardPart } from "../../keys";

/** One part of a board (the part name is also its API path); nothing loads while `invId` is undefined. */
function useBoardPart<T>(invId: string | undefined, part: BoardPart): UseQueryResult<T> {
  return useQuery({
    queryKey: ik.boardPart(invId, part),
    queryFn: () => api.get<T>(`/investigations/${invId}/${part}`),
    enabled: !!invId,
  });
}

/** The board's cards, oldest first. */
export function useBoardCards(invId: string | undefined): UseQueryResult<Card[]> {
  return useBoardPart<Card[]>(invId, "cards");
}

/** The board's timeline events. */
export function useBoardEvents(invId: string | undefined): UseQueryResult<TimelineEvent[]> {
  return useBoardPart<TimelineEvent[]>(invId, "events");
}

/** The observables tagged on the board. */
export function useBoardObservables(invId: string | undefined): UseQueryResult<InvestigationObservable[]> {
  return useBoardPart<InvestigationObservable[]>(invId, "observables");
}

/** The board's evidence. */
export function useBoardEvidence(invId: string | undefined): UseQueryResult<Evidence[]> {
  return useBoardPart<Evidence[]>(invId, "evidence");
}

/** The board's TTP reports. */
export function useBoardTtps(invId: string | undefined): UseQueryResult<TTPReportRow[]> {
  return useBoardPart<TTPReportRow[]>(invId, "ttp-reports");
}
