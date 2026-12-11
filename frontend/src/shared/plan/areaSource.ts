import type { RequirementsKey } from "@shared/requirements/data";
import type { PlanKey } from "./data";
import type { PlanSource, PlanTeam } from "./listData";

/** The query keys of an area that shows every team's plan: the Intel console, or Management. */
export interface AreaKeys {
  /** A team's plan under this area's query keys. */
  planKey: (wsId: string) => PlanKey;
  /** This area's requirements list. */
  listKey: RequirementsKey;
}

/** A team's plan in an area that shows every team's. */
export function areaSource({ id, name }: PlanTeam, { planKey, listKey }: AreaKeys): PlanSource {
  return { planKey: planKey(id), listKey, team: { id, name }, at: `/plan/${id}` };
}
