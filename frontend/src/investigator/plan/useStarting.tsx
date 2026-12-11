// Starting an investigation from the team's plan (SPEC 2.21): from a question, or from one of its technical questions.
import { useState, type ReactElement } from "react";
import type { PlanSource, StartFrom } from "@shared/plan/listData";
import { NewInvestigation } from "../space/NewInvestigation";
import type { NewInvestigationPreset } from "../space/newinvestigation/useCreateInvestigation";
import { useTeamPlan } from "./useTeamPlan";

/** What an investigation started from the plan is filled in with. */
function presetFrom({ q, hypothesis, row }: StartFrom): NewInvestigationPreset {
  return {
    title: row?.text ?? q.text,
    plan_question_id: q.id,
    plan_row_id: row?.id,
    ...(hypothesis !== undefined && { origin: "hypothesis", hypothesis }),
  };
}

export interface Starting {
  /** The plan of the team whose workspace is open, which starts them. */
  source: PlanSource;
  /** The New investigation dialog, while one is being started. */
  dialog: ReactElement | null;
}

/** The team's plan, and the dialog that starts an investigation from it. */
export function useStarting(): Starting {
  const [from, setFrom] = useState<StartFrom | null>(null);
  const plan = useTeamPlan();
  return {
    source: { ...plan, onStart: setFrom },
    dialog: from && <NewInvestigation wsId={plan.team.id} preset={presetFrom(from)} onClose={() => setFrom(null)} />,
  };
}
