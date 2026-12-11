import type { RequirementsKey } from "@shared/requirements/data";
import type { PlanKey } from "./data";
import type { PlanSource, PlanTeam } from "./listData";

/** What an area that shows every team's plan has of its own: the Intel console, or Management. */
export interface AreaKeys {
  /** A team's plan under this area's query keys. */
  planKey: (wsId: string) => PlanKey;
  /** This area's requirements list. */
  listKey: RequirementsKey;
  /** An investigation's page in this area. */
  boardPath: (id: string) => string;
}

/** A team's plan in an area that shows every team's. */
export function areaSource({ id, name }: PlanTeam, { planKey, listKey, boardPath }: AreaKeys): PlanSource {
  return { planKey: planKey(id), listKey, team: { id, name }, at: `/plan/${id}`, boardPath };
}
