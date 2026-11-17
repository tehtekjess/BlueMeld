import { useQuery } from "@tanstack/react-query";
import { api } from "@shared/api";
import { toast, toastError } from "@shared/toast";
import type { ReturnedQuestions } from "@shared/types";
import type { QueryLike } from "@shared/ui/QueryState";
import type { ChartCtx } from "../chartCtx";
import { questionKeys } from "./questionKeys";

/** Questions reviewers sent back with TTP reports, and adding one to the team's questions. */
export interface ReturnedQuestionsState {
  /** The reviews' questions as loaded, for `QueryView`: its spinner, and its error with Try again. */
  query: QueryLike<ReturnedQuestions[]>;
  /** Reviews with questions not added yet (only those questions). */
  pending: ReturnedQuestions[];
  /** Adds one to the team's questions; settles once the lists have reloaded. A failure is toasted. */
  add: (r: ReturnedQuestions, question: string) => Promise<void>;
}

/** The questions that came back from reviews of the team's TTP reports and are not tracked yet. */
export function useReturnedQuestions(ctx: ChartCtx): ReturnedQuestionsState {
  const returned = useQuery({
    queryKey: questionKeys.returned(ctx.wsId),
    queryFn: () => api.get<ReturnedQuestions[]>(`/workspaces/${ctx.wsId}/questions/returned`),
  });
  const add = async (r: ReturnedQuestions, question: string): Promise<void> => {
    try {
      await api.post(`/workspaces/${ctx.wsId}/questions`, {
        anchor_kind: "investigation",
        anchor_id: r.investigation_id,
        text: question,
        for_kind: "team",
        review_id: r.review_id,
      });
      toast("Added to the team's questions");
      // settles once the list no longer offers the question, so its Add can't send it twice
      await Promise.all([returned.refetch(), ctx.refresh()]);
    } catch (e) {
      toastError(e);
    }
  };
  const pending = (returned.data ?? [])
    .map((r) => ({ ...r, questions: r.questions.filter((q) => !q.added) }))
    .filter((r) => r.questions.length);
  return { query: returned, pending, add };
}
