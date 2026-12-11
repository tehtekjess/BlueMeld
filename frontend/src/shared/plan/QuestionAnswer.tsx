import type { ReactElement, ReactNode } from "react";
import { plural } from "../format";
import type { InvestigationPlan, PlanQuestion } from "../types";
import { Button } from "../ui/Button";
import { byWhen, useDecider } from "./bits";
import type { QuestionDo } from "./QuestionPlan";

export interface QuestionAnswerProps {
  plan: InvestigationPlan;
  /** The reader answers it. */
  decides: boolean;
  /** It has left the plan: nothing can be done with it. */
  gone: boolean;
  onDo: (what: QuestionDo) => void;
}

/** A question's answer, why it was said not to answer it, and what the reader may do about it. */
export function QuestionAnswer({ plan, decides, gone, onDo }: QuestionAnswerProps): ReactElement {
  const q = plan.question;
  const buttons: ReactNode[] = [
    decides && (
      <Button key="answer" variant={q.status === "answered" ? "default" : "primary"} onClick={() => onDo("answer")}>
        {q.answer ? "Answer again" : "Write the answer"}
      </Button>
    ),
    q.status === "answered" && !gone && (
      <Button key="reopen" onClick={() => onDo("reopen")}>
        Not actually answered…
      </Button>
    ),
  ].filter(Boolean);
  return (
    <section className="panel plan-question-answer" aria-labelledby="plan-answer-title">
      <h2 id="plan-answer-title" className="plan-sub">
        {q.reopened ? "Earlier answer" : "Answer"}
      </h2>
      {q.answer ? <Given q={q} /> : <NotYet plan={plan} decides={decides} />}
      {buttons.length > 0 && <div className="plan-row-actions plan-left">{buttons}</div>}
    </section>
  );
}

/** The answer it has, and why it was reopened, when it was. */
function Given({ q }: { q: PlanQuestion }): ReactElement {
  return (
    <>
      {q.answer && (
        <div>
          <p className="plan-question-answer-text">{q.answer.text}</p>
          <p className="plan-meta">{byWhen(q.answer.by, q.answer.at)}</p>
        </div>
      )}
      {q.reopened && (
        <div className="callout callout-danger">
          <div>
            <p className="plan-question-answer-text">
              <strong>Not actually answered:</strong> {q.reopened.why}
            </p>
            <p className="plan-meta">{byWhen(q.reopened.by, q.reopened.at)}</p>
          </div>
        </div>
      )}
    </>
  );
}

/** That it isn't answered, how far its technical questions have come, and for the team, who answers it. */
function NotYet({ plan, decides }: { plan: InvestigationPlan; decides: boolean }): ReactElement {
  const decider = useDecider();
  const { rows, rows_answered: answered } = plan.question;
  const far =
    rows > 0 && `${answered} of ${plural(rows, "technical question")} ${answered === 1 ? "is" : "are"} answered.`;
  const who = plan.works && !decides && `${decider} writes the answer from what the team finds.`;
  return <p className="plan-none">{["Not answered yet.", far, who].filter(Boolean).join(" ")}</p>;
}
