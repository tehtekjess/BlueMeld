import type { ReactElement } from "react";
import type { PlanQuestion, PlanQuestionChange } from "../types";
import { MarkedText } from "./bits";
import { underName, type Named } from "./planRows";
import { questionChangeShown, underNow } from "./questions";
import { Line } from "./SuggestedChange";

export interface SuggestedQuestionChangeProps {
  q: PlanQuestion;
  change: PlanQuestionChange;
  plan: Named;
}

/** What a suggested change would set, against what the question says now: what it adds underlined, what it takes away
 * struck through. What it leaves as it is isn't shown. */
export function SuggestedQuestionChange({ q, change, plan }: SuggestedQuestionChangeProps): ReactElement {
  const c = questionChangeShown(q, change);
  if (c.nothing) return <p className="plan-none">The question says this already.</p>;
  return (
    <dl className="plan-change">
      {c.text !== null && (
        <Line name="Question">
          <MarkedText before={q.text} after={c.text} />
        </Line>
      )}
      {c.under && (
        <Line name="Under">
          <del>{underName(underNow(q), plan)}</del> <ins>{underName(c.under, plan)}</ins>
        </Line>
      )}
    </dl>
  );
}
