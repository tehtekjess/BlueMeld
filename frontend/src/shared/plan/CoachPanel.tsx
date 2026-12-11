// The coach on a team's plan (SPEC 5), opened from the plan's heading: it reviews the plan, or answers a question
// about it. Its checks need no model; its observations, its other reading of the facts and its answers do. It never
// changes the plan: a check's button opens the plan's own dialog, filled in, for the reader to send or not.
import { useState, type ReactElement } from "react";
import { Sparkles } from "lucide-react";
import { useLabels } from "../auth";
import { usePlanRequirements } from "../requirements/data";
import type { PlanCoach } from "../types";
import { Drawer } from "../ui/Drawer";
import { QueryView } from "../ui/QueryView";
import { Term } from "../ui/Term";
import type { CheckContext } from "./coachChecks";
import { CoachAsk } from "./CoachAsk";
import { usePlanCoach } from "./coachData";
import { CoachReview } from "./CoachReview";
import { MODE_LABEL } from "./coachStates";
import { usePlanTop } from "./data";
import { usePlanList, type PlanSource } from "./listData";
import { PlanDialogs, type PlanDialog } from "./PlanDialogs";
import "./plan-coach.css";

export interface CoachPanelProps {
  source: PlanSource;
  onClose: () => void;
}

/** The coach's panel over the plan, and the plan's dialog a check opened from it. */
export function CoachPanel({ source, onClose }: CoachPanelProps): ReactElement {
  const labels = useLabels();
  const coach = usePlanCoach(source.planKey, source.team.id);
  const list = usePlanList(source.planKey, source.team.id).data;
  const ctx: CheckContext = {
    list,
    assumptions: usePlanTop(source.planKey, source.team.id).data?.assumptions,
    requirements: usePlanRequirements(source.listKey, source.team.id).data?.requirements,
    management: labels.management || "Management",
  };
  const [dialog, setDialog] = useState<PlanDialog | null>(null);
  return (
    <>
      <Drawer label="Coach" head={<Head coach={coach.data} />} onClose={onClose} className="plan-coach">
        <p className="plan-meta">
          The <Term id="coach">coach</Term> reads this {(labels.workspace || "team").toLowerCase()}&apos;s plan, and
          nothing else. It suggests; nothing on the plan changes until someone acts on a suggestion.
        </p>
        <QueryView query={coach} errorTitle="Could not load the coach">
          {(c) => (
            <>
              <CoachReview coach={c} source={source} ctx={ctx} onAct={setDialog} />
              <CoachAsk coach={c} source={source} />
            </>
          )}
        </QueryView>
      </Drawer>
      {dialog && list && <PlanDialogs dialog={dialog} source={source} list={list} onClose={() => setDialog(null)} />}
    </>
  );
}

/** The panel's title, and the coach's mode once it is known. */
function Head({ coach }: { coach: PlanCoach | undefined }): ReactElement {
  return (
    <>
      <Sparkles size={16} aria-hidden className="plan-coach-icon" />
      <h2>Coach</h2>
      {coach && <span className="badge badge-coach">{MODE_LABEL[coach.mode]}</span>}
    </>
  );
}
