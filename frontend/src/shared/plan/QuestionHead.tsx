// The top of a question's investigation plan (SPEC 2.21): where it is on the plan, its words, and where it stands.
import type { ReactElement, RefObject } from "react";
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { ago, fmtTime } from "../format";
import type { InvestigationPlan, PlanRequirement } from "../types";
import { Term } from "../ui/Term";
import { PriorityTag, StatusBadge } from "./badges";
import type { PlanSource } from "./listData";
import { OwnerName } from "./OwnerName";
import { useWayBack } from "./planPlace";
import { placeOf } from "./planRows";
import { standingOf, type Reader } from "./questions";
import { RequirementChips } from "./RequirementChips";

export interface QuestionHeadProps {
  plan: InvestigationPlan;
  source: PlanSource;
  /** The requirements on the list, in order; null when they couldn't be loaded. */
  requirements: readonly PlanRequirement[] | null;
  reader: Pick<Reader, "id" | "orders">;
  /** Choose who owns it. */
  onOwner: () => void;
  titleRef: RefObject<HTMLHeadingElement | null>;
}

export function QuestionHead({
  plan,
  source,
  requirements,
  reader,
  onOwner,
  titleRef,
}: QuestionHeadProps): ReactElement {
  const q = plan.question;
  return (
    <header className="plan-question-head">
      <Crumbs plan={plan} source={source} requirements={requirements} />
      <div className="plan-kicker">
        <Term id="investigation_plan" />
      </div>
      <h1 className="plan-question-title" tabIndex={-1} ref={titleRef}>
        {q.text}
      </h1>
      <div className="plan-question-facts">
        <span>
          <span className="sr-only">Priority: </span>
          <PriorityTag level={q.level} />
        </span>
        <span>
          <span className="sr-only">Status: </span>
          <StatusBadge status={standingOf(q)} />
        </span>
        <span className="plan-meta">
          Owner: <OwnerName owner={q.owner} readerId={reader.id} />
          {reader.orders && (
            <>
              {" · "}
              <button type="button" className="plan-link-button" aria-label="Change the owner" onClick={onOwner}>
                Change
              </button>
            </>
          )}
        </span>
        <span className="plan-meta" title={fmtTime(q.updated_at)}>
          Updated {ago(q.updated_at)}
        </span>
        {plan.hypothesis && requirements && (
          <RequirementChips ids={plan.hypothesis.requirement_ids} requirements={requirements} />
        )}
      </div>
    </header>
  );
}

/** The plan, at this question, then what the question sits under. */
function Crumbs({ plan, source, requirements }: Pick<QuestionHeadProps, "plan" | "source" | "requirements">) {
  const back = useWayBack(source, plan.question.id);
  const hypotheses = plan.hypothesis ? [plan.hypothesis] : [];
  const place = placeOf(plan.question, { list: { hypotheses }, groups: [], requirements });
  return (
    <nav className="plan-breadcrumb" aria-label="Where this question is">
      <Link to={back} className="plan-breadcrumb-back">
        Plan · {source.team.name}
      </Link>
      {place && (
        <>
          <ChevronRight size={14} aria-hidden />
          <span className="plan-breadcrumb-head">{place.head}</span>
          <ChevronRight size={14} aria-hidden />
          <span>{place.text}</span>
        </>
      )}
    </nav>
  );
}
