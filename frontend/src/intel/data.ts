// Queries that several Intel pages (and the navigation counts) share.
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { api, qs } from "@shared/api";
import type { ActionRequest, IntelTTPRow, Question } from "@shared/types";
import { ik } from "./keys";

/** The review queue: TTP reports with the Intel cell, held ones included (GET /intel/queue). */
export function useReviewQueue(): UseQueryResult<IntelTTPRow[]> {
  return useQuery({ queryKey: ik.queue, queryFn: () => api.get<IntelTTPRow[]>("/intel/queue") });
}

/** Action requests in one status ("raised" are waiting for the Intel cell's endorsement). */
export function useActionRequests(status: string): UseQueryResult<ActionRequest[]> {
  return useQuery({
    queryKey: ik.actions(status),
    queryFn: () => api.get<ActionRequest[]>(`/intel/action-requests?status=${status}`),
  });
}

/** Questions by status and by whom they are for; "" means any. An empty status is sent as it is (`status=`):
 * left out, the server lists only the open ones. */
export function useQuestionList(status: string, forKind: string): UseQueryResult<Question[]> {
  return useQuery({
    queryKey: ik.questionList(status, forKind),
    queryFn: () =>
      api.get<Question[]>(
        `/intel/questions?status=${encodeURIComponent(status)}${qs({ for_kind: forKind }).replace("?", "&")}`,
      ),
  });
}
