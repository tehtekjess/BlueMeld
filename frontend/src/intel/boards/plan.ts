// A team's plan in the Intel console, as a board there leads to it.
import type { PlanSource } from "@shared/plan/listData";
import { ik } from "../keys";

/** The team's plan page. */
export function planPath(wsId: string): string {
  return `/plan/${wsId}`;
}

/** Where the plan of a board's team is loaded from. */
export function planOf(team: PlanSource["team"]): PlanSource {
  return {
    planKey: ik.plan(team.id),
    listKey: ik.requirements,
    team,
    at: planPath(team.id),
    boardPath: (id) => `/b/${id}`,
  };
}
