// The team's plan in the investigator (SPEC 2.21, 8): its working theory, what Management needs to know, what it knows,
// and its hypotheses and questions.
import { useState, type ReactElement } from "react";
import { useLabels } from "@shared/auth";
import { AddToPlan } from "@shared/plan/AddToPlan";
import type { PlanSource, StartFrom } from "@shared/plan/listData";
import { TeamPlan } from "@shared/plan/TeamPlan";
import { YourQuestions } from "@shared/plan/YourQuestions";
import { NewInvestigation } from "../space/NewInvestigation";
import type { NewInvestigationPreset } from "../space/newinvestigation/useCreateInvestigation";
import { useTeamPlan } from "./useTeamPlan";

/** What an investigation started from a question is filled in with. */
function presetFrom({ q, hypothesis }: StartFrom): NewInvestigationPreset {
  return {
    title: q.text,
    plan_question_id: q.id,
    ...(hypothesis !== undefined && { origin: "hypothesis", hypothesis }),
  };
}

export function TeamPlanPage(): ReactElement {
  const labels = useLabels();
  const [starting, setStarting] = useState<StartFrom | null>(null);
  const plan = useTeamPlan();
  const source: PlanSource = { ...plan, onStart: setStarting };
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
        <AddToPlan source={source} />
      </div>
      <TeamPlan source={source} />
      {starting && (
        <NewInvestigation wsId={source.team.id} preset={presetFrom(starting)} onClose={() => setStarting(null)} />
      )}
    </div>
  );
}
