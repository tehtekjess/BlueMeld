// The coach on a team's plan (SPEC 5): the person's coach there and their runs, and asking it for a review or a
// question. Its query sits under the plan's own key. No live message says that a run has been answered, so the panel
// asks again every 2 seconds while the coach is answering the person (`busy`, a run of theirs here or a question on a
// board), until the time it stops holding them (`busy.until`), and not once a read has failed: as the board's
// `coachBusy` does (investigator/data.ts). A run still queued after that reads as no longer answering.
import { useEffect, useReducer } from "react";
import { useQuery, useQueryClient, type QueryStatus, type UseQueryResult } from "@tanstack/react-query";
import { api } from "../api";
import type { PlanCoach, PlanCoachRun } from "../types";
import type { PlanKey } from "./data";

/** How often the panel asks again while the coach is answering the person. */
export const QUEUED_POLL_MS = 2_000;
/** The longest the panel waits before it looks at the clock again (a timer can't wait past about 24 days). */
const MAX_WAIT_MS = 30_000;

/** The query key of the person's coach on the plan whose query is under `planKey`. */
export function planCoachKey(planKey: PlanKey): PlanKey {
  return [...planKey, "coach"];
}

/** What `coachWaits` reads of the query: its result, or its state. */
export interface PlanCoachRead {
  data: PlanCoach | undefined;
  status: QueryStatus;
}

/** Whether the coach is still answering the person: while the coach says so, until the time it stops holding them,
 * and not once the coach can't be read (a failed read keeps the last answer, busy and all). */
export function coachWaits(q: PlanCoachRead, now = Date.now()): boolean {
  const busy = q.data?.busy;
  return !!busy && q.status !== "error" && now < Date.parse(busy.until);
}

/** Whether a run of the person's is still being answered: it is queued, and it is what holds them (asked no
 * earlier than the question the coach is answering). One queued past that is no longer being answered. */
export function answering(run: PlanCoachRun, coach: PlanCoach, waits: boolean): boolean {
  const busy = coach.busy;
  return run.status === "queued" && waits && busy !== null && Date.parse(run.asked_at) >= Date.parse(busy.since);
}

/** The person's coach on the plan, and whether it is still answering them. */
export interface PanelCoach {
  query: UseQueryResult<PlanCoach>;
  waits: boolean;
}

/** The person's coach on the team's plan, read again every `QUEUED_POLL_MS` while it is answering them. The panel
 * draws again when the time it holds them is up, so a run queued past it reads as no longer answering with no new
 * read. */
export function usePlanCoach(planKey: PlanKey, wsId: string): PanelCoach {
  const query = useQuery({
    queryKey: planCoachKey(planKey),
    queryFn: () => api.get<PlanCoach>(`/workspaces/${wsId}/plan/coach`),
    refetchInterval: (q) => (coachWaits(q.state) ? QUEUED_POLL_MS : false),
  });
  const waits = coachWaits(query);
  const until = query.data?.busy?.until;
  const [checks, checkAgain] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!waits || !until) return undefined;
    const timer = setTimeout(checkAgain, Math.min(Date.parse(until) - Date.now(), MAX_WAIT_MS));
    return () => clearTimeout(timer);
  }, [waits, until, checks]);
  return { query, waits };
}

/** Asking the coach on a plan; each reloads the person's coach there once it is asked or refused. */
export interface CoachRequests {
  /** Review the plan: the checks at once, and a model's observations once it has answered. */
  review: () => Promise<PlanCoachRun>;
  /** Ask the coach a question about the plan, for a model to answer. */
  ask: (question: string) => Promise<PlanCoachRun>;
}

/** Asking the coach on the plan whose query is under `planKey`. */
export function useCoachRequests(planKey: PlanKey, wsId: string): CoachRequests {
  const client = useQueryClient();
  const base = `/workspaces/${wsId}/plan/coach`;
  const reload = async (asked: Promise<PlanCoachRun>): Promise<PlanCoachRun> => {
    try {
      return await asked;
    } finally {
      await client.invalidateQueries({ queryKey: planCoachKey(planKey) });
    }
  };
  return {
    review: () => reload(api.post<PlanCoachRun>(`${base}/review`, {})),
    ask: (question) => reload(api.post<PlanCoachRun>(`${base}/ask`, { question })),
  };
}
