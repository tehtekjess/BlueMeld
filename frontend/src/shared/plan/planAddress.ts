// How a team's plan is arranged and narrowed, kept in the address (SPEC 2.21): a link shows the same thing, and Back goes
// back to what showed before.
import { useSearchParams } from "react-router-dom";
import { NO_FILTER, type PlanFilter } from "./planFilter";
import type { PlanView } from "./planShown";

const PARAM = {
  view: "view",
  open: "open",
  mine: "mine",
  tactic: "tactic",
  requirement: "requirement",
  waiting: "waiting",
} as const;

/** What a switch that is on is in the address. */
const ON = "1";

export interface PlanAt {
  view: PlanView;
  filter: PlanFilter;
}

/** What an address says of the plan; what it doesn't say is the plan by tactic, all of it. */
export function planAt(params: URLSearchParams): PlanAt {
  const on = (name: string): boolean => params.get(name) === ON;
  return {
    view: params.get(PARAM.view) === "priority" ? "priority" : "tactic",
    filter: {
      open: on(PARAM.open),
      mine: on(PARAM.mine),
      tactic: params.get(PARAM.tactic) || null,
      requirements: params.getAll(PARAM.requirement).filter(Boolean),
      waiting: on(PARAM.waiting),
    },
  };
}

/** The same address, saying this of the plan. What else is in it stays, such as the system open beside it. */
export function addressOf({ view, filter }: PlanAt, params: URLSearchParams): URLSearchParams {
  const next = new URLSearchParams(params);
  Object.values(PARAM).forEach((name) => next.delete(name));
  if (view === "priority") next.set(PARAM.view, view);
  for (const name of ["open", "mine", "waiting"] as const) if (filter[name]) next.set(PARAM[name], ON);
  if (filter.tactic !== null) next.set(PARAM.tactic, filter.tactic);
  filter.requirements.forEach((id) => next.append(PARAM.requirement, id));
  return next;
}

/** The whole plan, arranged as the address has it: what a link to something on it opens. */
export function wholePlanAt(params: URLSearchParams): URLSearchParams {
  return addressOf({ view: planAt(params).view, filter: NO_FILTER }, params);
}

export interface PlanAddress extends PlanAt {
  /** Show the plan so, in an address of its own, which Back leaves again; or (`correct`) in the place of this one. */
  go: (to: Partial<PlanAt>, how?: { correct: boolean }) => void;
}

export function usePlanAddress(): PlanAddress {
  const [params, setParams] = useSearchParams();
  const at = planAt(params);
  return {
    ...at,
    go: (to, { correct } = { correct: false }) =>
      setParams((now) => addressOf({ ...planAt(now), ...to }, now), { replace: correct }),
  };
}
