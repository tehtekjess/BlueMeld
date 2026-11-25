import type { ReactElement, ReactNode } from "react";
import { QueryView } from "../ui/QueryView";
import { usePlanChanges, usePlanTop, type PlanKey } from "./data";
import { WhatWeKnow } from "./WhatWeKnow";
import { WorkingTheory } from "./WorkingTheory";
import "./plan.css";

/** The top of a team's plan: its working theory, then `between` (what Management needs to know), then what it knows
 * (SPEC 2.21). The area gives the query key, so its live topic reloads it. */
export function PlanTop({
  planKey,
  wsId,
  between,
}: {
  planKey: PlanKey;
  wsId: string;
  between?: ReactNode;
}): ReactElement {
  const top = usePlanTop(planKey, wsId);
  const changes = usePlanChanges(planKey, wsId);
  return (
    <QueryView query={top} errorTitle="Could not load the plan">
      {(t) => (
        <div className="plan-top">
          <WorkingTheory top={t} changes={changes} planKey={planKey} wsId={wsId} />
          {between}
          <WhatWeKnow facts={t.facts} assumptions={t.assumptions} changes={changes} />
        </div>
      )}
    </QueryView>
  );
}
