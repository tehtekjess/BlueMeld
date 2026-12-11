import { useRef, useState, type ReactElement } from "react";
import { Link } from "react-router-dom";
import { useMe } from "../auth";
import type { InvestigationPlan, PlanRequirement } from "../types";
import { AnswerQuestionDialog } from "./AnswerQuestionDialog";
import { LinkInvestigations } from "./LinkInvestigations";
import type { PlanSource } from "./listData";
import { OwnerDialog } from "./OwnerDialog";
import { useWayBack } from "./planPlace";
import { QuestionAnswer } from "./QuestionAnswer";
import { QuestionHead } from "./QuestionHead";
import { QuestionInvestigations } from "./QuestionInvestigations";
import { ReopenQuestionDialog } from "./ReopenQuestionDialog";
import { TechGrid } from "./TechGrid";
import { useBoardsLive } from "./useBoardsLive";
import { useFocusKept } from "./useFocusKept";

export interface QuestionPlanProps {
  plan: InvestigationPlan;
  source: PlanSource;
  /** The requirements on the list, in order; null when they couldn't be loaded. */
  requirements: readonly PlanRequirement[] | null;
  /** The question has left the plan since it was loaded. */
  gone: boolean;
}

/** Something done with the question, in a dialog. */
export type QuestionDo = "answer" | "reopen" | "owner" | "link";

/** A question, its answer, the investigations that work it, and its technical questions. Once it has left the plan
 * nothing more can be done with it, and what was being typed stays to be copied. */
export function QuestionPlan({ plan, source, requirements, gone }: QuestionPlanProps): ReactElement {
  const [doing, setDoing] = useState<QuestionDo | null>(null);
  const title = useRef<HTMLHeadingElement | null>(null);
  const keepsFocus = useFocusKept(title);
  const reader = {
    id: useMe().user.id,
    decides: plan.decides && !gone,
    orders: plan.orders && !gone,
  };
  const q = plan.question;
  const link = (): void => setDoing("link");
  useBoardsLive(source.planKey, plan);
  return (
    <div className="plan-question" {...keepsFocus}>
      {gone && <Gone source={source} pqId={q.id} />}
      <QuestionHead
        plan={plan}
        source={source}
        requirements={requirements}
        reader={reader}
        onOwner={() => setDoing("owner")}
        titleRef={title}
      />
      <div className="plan-question-top">
        <QuestionAnswer plan={plan} decides={reader.decides} gone={gone} onDo={setDoing} />
        <QuestionInvestigations plan={plan} source={source} gone={gone} onLink={link} />
      </div>
      <TechGrid plan={plan} source={source} gone={gone} onLink={link} />
      {doing && <QuestionDialogs doing={doing} plan={plan} source={source} onClose={() => setDoing(null)} />}
    </div>
  );
}

/** What says that the question has left the plan while it was open. */
function Gone({ source, pqId }: { source: PlanSource; pqId: string }): ReactElement {
  const back = useWayBack(source, pqId);
  return (
    <div className="callout callout-warn" role="status">
      <p>
        <strong>This question is no longer on the plan.</strong> Somebody took it off, so nothing here can be saved.
        Copy what you were typing, if you need it, and <Link to={back}>go back to the plan</Link>.
      </p>
    </div>
  );
}

interface QuestionDialogsProps {
  doing: QuestionDo;
  plan: InvestigationPlan;
  source: PlanSource;
  onClose: () => void;
}

function QuestionDialogs({ doing, plan, source, onClose }: QuestionDialogsProps): ReactElement {
  const props = { q: plan.question, source, onClose };
  if (doing === "answer") return <AnswerQuestionDialog {...props} />;
  if (doing === "link") return <LinkInvestigations {...props} />;
  return doing === "reopen" ? <ReopenQuestionDialog {...props} /> : <OwnerDialog {...props} />;
}
