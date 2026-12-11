import type { ReactElement, ReactNode } from "react";
import { QueryView } from "../ui/QueryView";
import { usePlanChanges, usePlanTop } from "./data";
import type { PlanSource } from "./listData";
import { WhatWeKnow } from "./WhatWeKnow";
import { WorkingTheory } from "./WorkingTheory";
import "./plan.css";

/** The top of a team's plan: its working theory, then `between` (what Management needs to know), then what it knows
 * (SPEC 2.21). The area gives the query key, so its live topic reloads it. */
export function PlanTop({ source, between }: { source: PlanSource; between?: ReactNode }): ReactElement {
  const { planKey } = source;
  const wsId = source.team.id;
  const top = usePlanTop(planKey, wsId);
  const changes = usePlanChanges(planKey, wsId);
  return (
    <QueryView query={top} errorTitle="Could not load the plan">
      {(t) => (
        <div className="plan-top">
          <WorkingTheory top={t} changes={changes} planKey={planKey} wsId={wsId} />
          {between}
          <WhatWeKnow top={t} changes={changes} source={source} />
        </div>
      )}
    </QueryView>
  );
}
