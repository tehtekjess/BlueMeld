// Where a team's plan and its questions' investigation plans are, and the way between them (SPEC 2.21).
import { useLocation } from "react-router-dom";
import type { PlanSource } from "./listData";

/** The page of a question's investigation plan, within the area whose page of the plan is at `plan` ("/w/ws_1/plan" in
 * the investigator, "/plan/ws_1" in the Intel console and Management). */
export function questionPath(plan: string, id: string): string {
  return `${plan}/${id}`;
}

/** A technical question on its question's investigation plan. */
export function rowPath(plan: string, questionId: string, rowId: string): string {
  return `${questionPath(plan, questionId)}#${rowId}`;
}

/** The question in the plan's list, the plan arranged and narrowed as `search` says. */
export function questionInList(plan: string, id: string, search = ""): string {
  return `${plan}${search && `?${search}`}#${id}`;
}

/** What a link to a question keeps of the plan it was on: how the plan was arranged and narrowed, in its address. */
interface Left {
  planSearch: string;
}

function isLeft(state: unknown): state is Left {
  return typeof state === "object" && state !== null && "planSearch" in state && typeof state.planSearch === "string";
}

/** A link to a question's investigation plan, from the plan. */
export interface QuestionLink {
  to: string;
  state: Left;
}

/** The link to a question's investigation plan from the plan that is open. */
export function useQuestionLink({ at }: PlanSource, pqId: string): QuestionLink {
  const { search } = useLocation();
  return { to: questionPath(at, pqId), state: { planSearch: search } };
}

/** The address of the plan, at a question on it: arranged and narrowed as it was when the reader left it. */
export function useWayBack({ at }: PlanSource, pqId: string): string {
  const state: unknown = useLocation().state;
  return `${at}${isLeft(state) ? state.planSearch : ""}#${pqId}`;
}

/** The id that the address names (`#pqn_…`); empty for none. */
export function useAddressedId(): string {
  const { hash } = useLocation();
  return hash.slice(1);
}
