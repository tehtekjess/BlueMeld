// The team's plan in the investigator (SPEC 2.21, 8): its working theory, what Management needs to know, what it knows,
// and its hypotheses and questions; and the coach, on request (SPEC 5).
import type { ReactElement } from "react";
import { useLabels } from "@shared/auth";
import { AddToPlan } from "@shared/plan/AddToPlan";
import { CoachButton } from "@shared/plan/CoachButton";
import { TeamPlan } from "@shared/plan/TeamPlan";
import { YourQuestions } from "@shared/plan/YourQuestions";
import { useStarting } from "./useStarting";

export function TeamPlanPage(): ReactElement {
  const labels = useLabels();
  const { source, dialog } = useStarting();
  return (
    <div className="page plan-page">
      <div className="page-head">
        <div className="titles">
          <h1>Plan</h1>
          <div className="sub">
            What this {labels.workspace.toLowerCase() || "team"} thinks is happening, and what it knows.
            <YourQuestions source={source} />
          </div>
        </div>
        <CoachButton source={source} />
        <AddToPlan source={source} />
      </div>
      <TeamPlan source={source} />
      {dialog}
    </div>
  );
}
