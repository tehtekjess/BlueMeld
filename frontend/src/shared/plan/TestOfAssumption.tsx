// What tests an assumption on a team's plan (SPEC 2.21): the question it was turned into, which leads to it in the list
// below; or that nothing does yet, with the way to turn it into one.
import type { ReactElement } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import type { PlanKnown, PlanKnownQuestion } from "../types";
import { wholePlanAt } from "./planAddress";
import { questionInList } from "./planPlace";
import { standingLabel, type QuestionStanding } from "./questions";

export interface TestOfAssumptionProps {
  item: PlanKnown;
  /** Whether the reader adds a question directly; anyone else suggests it. */
  decides: boolean;
  /** The id of the assumption's words. */
  textId: string;
  /** Turn it into a question; none until the plan's lists have loaded. */
  onAsk: (() => void) | undefined;
  /** Where the question that tests it stands. */
  standing: (q: PlanKnownQuestion) => QuestionStanding;
}

/** Nothing, for one that is ruled out and that no question tests. */
export function TestOfAssumption(props: TestOfAssumptionProps): ReactElement | null {
  const { item, decides, textId, onAsk, standing } = props;
  if (item.question) return <TestedBy q={item.question} standing={standing(item.question)} />;
  if (item.ruled_out) return null;
  return (
    <>
      <Dot />
      <span>Nothing tests it yet</span>
      {onAsk && (
        <>
          <Dot />
          <button type="button" className="plan-link-button" aria-describedby={textId} onClick={onAsk}>
            {decides ? "Turn into a question" : "Suggest a question"}
          </button>
        </>
      )}
    </>
  );
}

function Dot(): ReactElement {
  return <span aria-hidden>·</span>;
}

/** The question that tests it, and where that stands. */
function TestedBy({ q, standing }: { q: PlanKnownQuestion; standing: QuestionStanding }): ReactElement {
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const stands = q.state === "suggested" ? "Waiting for approval" : standingLabel(standing);
  return (
    <span className="plan-know-test">
      <span>Tested by</span>
      <Link to={questionInList(pathname, q.id, wholePlanAt(params).toString())} title={q.text}>
        {q.text}
      </Link>
      <span>· {stands}</span>
    </span>
  );
}
