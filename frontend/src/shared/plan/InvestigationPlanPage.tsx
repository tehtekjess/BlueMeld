// A question's investigation plan (SPEC 2.21): the question and its answer, then the technical questions that would
// answer it. It belongs to the question, so it exists whether or not an investigation does.
import { useLayoutEffect, useRef, type ReactElement, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ClipboardList } from "lucide-react";
import { ApiError, HTTP_STATUS, isNotFound } from "../api";
import { usePlanRequirements } from "../requirements/data";
import { Empty } from "../ui/Empty";
import { Loading } from "../ui/Loading";
import { QueryView } from "../ui/QueryView";
import { useDecider } from "./bits";
import type { PlanSource } from "./listData";
import { useWayBack } from "./planPlace";
import { QuestionPlan } from "./QuestionPlan";
import { useInvestigationPlan } from "./techData";
import "./plan.css";
import "./plan-list.css";
import "./plan-tactics.css";
import "./plan-questions.css";
import "./plan-requirements.css";
import "./plan-grid.css";
import "./plan-editor.css";
import "./plan-worked.css";

export interface InvestigationPlanPageProps {
  source: PlanSource;
  pqId: string;
}

export function InvestigationPlanPage(props: InvestigationPlanPageProps): ReactElement {
  const page = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    // the page before it may have been scrolled down; a row that the address names is scrolled to after this, once it
    // is drawn, which may be at once
    page.current?.scrollIntoView({ block: "start" });
  }, []);
  return (
    <div className="page plan-page plan-page-wide" ref={page}>
      <Loaded {...props} />
    </div>
  );
}

/** Whether a request was refused because the question still waits for approval. */
function isWaiting(e: unknown): boolean {
  return e instanceof ApiError && e.status === HTTP_STATUS.conflict;
}

/** The question, once it and the requirements it names have loaded. */
function Loaded({ source, pqId }: InvestigationPlanPageProps): ReactElement {
  const plan = useInvestigationPlan(source, pqId);
  const requirements = usePlanRequirements(source.listKey, source.team.id);
  const gone = isNotFound(plan.error);
  if (plan.data === undefined) {
    if (gone) return <NotThere source={source} pqId={pqId} />;
    if (isWaiting(plan.error)) return <StillSuggested source={source} pqId={pqId} />;
    if (requirements.isPending && !plan.isError) return <Loading />;
  }
  return (
    <QueryView query={plan} errorTitle="Could not load the investigation plan">
      {(p) => (
        <QuestionPlan plan={p} source={source} requirements={requirements.data?.requirements ?? null} gone={gone} />
      )}
    </QueryView>
  );
}

function NotThere(props: InvestigationPlanPageProps): ReactElement {
  return (
    <InPlaceOfIt {...props} title="Question not found">
      It isn't on this plan. It may have been taken off, or the link may be wrong.
    </InPlaceOfIt>
  );
}

function StillSuggested(props: InvestigationPlanPageProps): ReactElement {
  return (
    <InPlaceOfIt {...props} title="This question waits for approval">
      It gets its investigation plan once {useDecider()} approves it.
    </InPlaceOfIt>
  );
}

interface InPlaceOfItProps extends InvestigationPlanPageProps {
  title: string;
  children: ReactNode;
}

/** What shows in place of a question that has no investigation plan, with the way back. */
function InPlaceOfIt({ source, pqId, title, children }: InPlaceOfItProps): ReactElement {
  const back = useWayBack(source, pqId);
  return (
    <div className="panel">
      <Empty icon={<ClipboardList size={28} />} title={title} action={<Link to={back}>Back to the plan</Link>}>
        {children}
      </Empty>
    </div>
  );
}
