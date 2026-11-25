// The team's plan in the investigator (SPEC 2.21, 8): its working theory, what Management needs to know, and what it
// knows. Hypotheses by tactic and questions follow in later steps.
import type { ReactElement } from "react";
import { useParams } from "react-router-dom";
import { useLabels } from "@shared/auth";
import { PlanTop } from "@shared/plan/PlanTop";
import { TeamRequirementsBlock } from "@shared/plan/TeamRequirementsBlock";
import { qk } from "../data";

export function TeamPlanPage(): ReactElement {
  const { wsId = "" } = useParams();
  const labels = useLabels();
  return (
    <div className="page plan-page">
      <div className="page-head">
        <div className="titles">
          <h1>Plan</h1>
          <div className="sub">
            What this {labels.workspace.toLowerCase() || "team"} thinks is happening, and what it knows.
          </div>
        </div>
      </div>
      <PlanTop planKey={qk.plan(wsId)} wsId={wsId} between={<TeamRequirementsBlock listKey={qk.requirements} />} />
    </div>
  );
}
