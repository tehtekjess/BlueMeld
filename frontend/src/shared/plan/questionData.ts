// Changing the questions on a team's plan, and who can own one (SPEC 2.21).
import { useRef } from "react";
import { useQuery, useQueryClient, type QueryClient, type UseQueryResult } from "@tanstack/react-query";
import { api } from "../api";
import type { PlanLevel, PlanList, PlanOwner, PlanQuestion } from "../types";
import type { MoveBy } from "../ui/MoveButtons";
import { useReloading, type PlanKey } from "./data";
import { planListKey } from "./listData";
import { movedQuestions, type NewQuestion, type QuestionPatch } from "./questions";

/** Who can own a question, by name: the team's members and the Intel cell. */
export function usePlanPeople(planKey: PlanKey, wsId: string): UseQueryResult<PlanOwner[]> {
  return useQuery({
    queryKey: [...planKey, "people"],
    queryFn: () => api.get<PlanOwner[]>(`/workspaces/${wsId}/plan/people`),
  });
}

/** The changes to a plan's questions, each reloading the plan once it is saved or refused. */
export interface QuestionChanges {
  /** Added by someone who decides; suggested by anyone else. */
  add: (q: NewQuestion) => Promise<PlanQuestion>;
  /** Changed by someone who decides; by anyone else, a change suggested (or their own suggestion written again). */
  edit: (id: string, patch: QuestionPatch) => Promise<PlanQuestion>;
  /** Approve a suggested question, or a suggested change, by its own id. */
  approve: (id: string) => Promise<PlanQuestion>;
  decline: (id: string) => Promise<unknown>;
  /** Whoever suggested it takes it back. */
  withdraw: (id: string) => Promise<unknown>;
  /** Take a question off the plan for good, for the whole team. */
  remove: (id: string) => Promise<unknown>;
  /** Move it one place up (-1) or down (1) in the order of work; the list shows it at once. */
  move: (id: string, by: MoveBy) => Promise<unknown>;
  setLevel: (id: string, level: PlanLevel) => Promise<unknown>;
  /** Give it an owner, or (null) none. */
  setOwner: (id: string, userId: string | null) => Promise<unknown>;
  answer: (id: string, text: string) => Promise<unknown>;
  /** Say that it is not actually answered, and why. */
  reopen: (id: string, why: string) => Promise<unknown>;
}

/** Moves under way: how many, the last of them, and the list as it was before the first. */
interface Moves {
  pending: number;
  last: Promise<unknown>;
  before: PlanList | undefined;
}

/** Show a move in the plan's list at once, and send it after the ones before it, so that the server makes them in the
 * order they were asked for. The list loads again once the last is made: a load under way as a question is moved
 * would put it back for a moment. A move that fails puts the list back as it was before them all. */
async function moveNow(client: QueryClient, planKey: PlanKey, moves: Moves, move: Move): Promise<void> {
  const key = planListKey(planKey);
  moves.pending += 1;
  await client.cancelQueries({ queryKey: key });
  if (moves.pending === 1) moves.before = client.getQueryData<PlanList>(key);
  client.setQueryData<PlanList>(
    key,
    (list) => list && { ...list, questions: movedQuestions(list.questions, move.id, move.by) },
  );
  const sent = moves.last.then(move.send);
  moves.last = sent.catch(() => undefined);
  try {
    await sent;
  } catch (e) {
    client.setQueryData(key, moves.before);
    throw e;
  } finally {
    moves.pending -= 1;
    if (moves.pending === 0) await client.invalidateQueries({ queryKey: planKey });
  }
}

interface Move {
  id: string;
  by: MoveBy;
  send: () => Promise<unknown>;
}

/** Changing the questions of the plan whose query is under `planKey`. */
export function useQuestionChanges(planKey: PlanKey, wsId: string): QuestionChanges {
  const reload = useReloading(planKey);
  const client = useQueryClient();
  const moves = useRef<Moves>({ pending: 0, last: Promise.resolve(), before: undefined });
  const base = `/workspaces/${wsId}/plan/questions`;
  const one = (id: string): string => `${base}/${id}`;
  return {
    add: (q) => reload(api.post<PlanQuestion>(base, q)),
    edit: (id, patch) => reload(api.patch<PlanQuestion>(one(id), patch)),
    approve: (id) => reload(api.post<PlanQuestion>(`${one(id)}/approve`, {})),
    decline: (id) => reload(api.post(`${one(id)}/decline`, {})),
    withdraw: (id) => reload(api.post(`${one(id)}/withdraw`, {})),
    remove: (id) => reload(api.del(one(id))),
    move: (id, by) => {
      const send = () => api.post(`${one(id)}/move`, { direction: by < 0 ? "up" : "down" });
      return moveNow(client, planKey, moves.current, { id, by, send });
    },
    setLevel: (id, level) => reload(api.put(`${one(id)}/level`, { level })),
    setOwner: (id, userId) => reload(api.put(`${one(id)}/owner`, { user_id: userId })),
    answer: (id, text) => reload(api.post(`${one(id)}/answer`, { text })),
    reopen: (id, why) => reload(api.post(`${one(id)}/reopen`, { why })),
  };
}
