import type { ReactElement } from "react";
import { plural } from "../format";
import type { InvestigationPlan, PlanQuestion } from "../types";
import { Button } from "../ui/Button";
import { cx } from "../ui/cx";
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
export function QuestionAnswer(props: QuestionAnswerProps): ReactElement {
  const { plan, decides } = props;
  const q = plan.question;
  return (
    <section className="panel plan-question-answer" aria-labelledby="plan-answer-title">
      <h2 id="plan-answer-title" className="plan-sub">
        {q.reopened ? "Earlier answer" : "Answer"}
      </h2>
      <Given q={q} />
      {q.status !== "answered" && <NotYet plan={plan} decides={decides} />}
      <Buttons {...props} />
    </section>
  );
}

function Buttons({ plan, decides, gone, onDo }: QuestionAnswerProps): ReactElement | null {
  const q = plan.question;
  const answered = q.status === "answered";
  const reopens = answered && !gone;
  if (!decides && !reopens) return null;
  return (
    <div className="plan-row-actions plan-left">
      {decides && (
        <Button variant={answered ? "default" : "primary"} onClick={() => onDo("answer")}>
          {q.answer ? "Answer again" : "Write the answer"}
        </Button>
      )}
      {reopens && <Button onClick={() => onDo("reopen")}>Not actually answered…</Button>}
    </div>
  );
}

/** The answer it has, and why it was reopened, when it was. */
function Given({ q }: { q: PlanQuestion }): ReactElement {
  return (
    <>
      {q.answer && (
        <div>
          <p className={cx("plan-question-answer-text", q.reopened && "muted")}>{q.answer.text}</p>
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

/** That it isn't answered (or not any more), how far its technical questions have come, and for the team, who answers it. */
function NotYet({ plan, decides }: { plan: InvestigationPlan; decides: boolean }): ReactElement | null {
  const decider = useDecider();
  const { rows, rows_answered: answered } = plan.question;
  const far = rows > 0 && `${answered} of ${plural(rows, "technical question")} answered so far.`;
  const who = plan.works && !decides && `${decider} writes the answer from what the team finds.`;
  const yet = !plan.question.reopened && "Not answered yet.";
  const said = [yet, far, who].filter(Boolean).join(" ");
  return said ? <p className="plan-none">{said}</p> : null;
}
