import { useState, type ReactElement } from "react";
import { Link } from "react-router-dom";
import type { InvestigationPlan } from "../types";
import { Button } from "../ui/Button";
import { investigationName, workedFirst, workWords } from "./links";
import type { PlanSource } from "./listData";
import { useInvestigationNoun } from "./useInvestigationNoun";
import "./plan-worked.css";

/** Up to this many show; of more, FOLDED of them do until all are asked for, so none is folded away alone. */
const SHOW_ALL_UP_TO = 4;
const FOLDED = 3;

const TITLE_ID = "plan-investigations-title";

export interface QuestionInvestigationsProps {
  plan: InvestigationPlan;
  source: PlanSource;
  /** The question has left the plan: nothing can be done with it. */
  gone: boolean;
  /** Link others to it. */
  onLink: () => void;
}

/** The investigations that work a question, beside its answer: each a link, with where it stands and its TTP reports; and
 * starting one, or linking one. */
export function QuestionInvestigations({ plan, source, gone, onLink }: QuestionInvestigationsProps): ReactElement {
  const noun = useInvestigationNoun();
  const { question: q, hypothesis, works } = plan;
  const { onStart } = source;
  const total = q.investigations.length;
  return (
    <section className="panel plan-question-part plan-question-worked" aria-labelledby={TITLE_ID}>
      <h2 id={TITLE_ID} className="plan-sub">
        {noun.head.many} {total > 0 && <span className="badge">{total}</span>}
      </h2>
      {total > 0 ? (
        <Investigations plan={plan} source={source} />
      ) : (
        <p className="plan-none">
          {works ? "None yet." : "None to show."} A question can be answered without {noun.a}.
        </p>
      )}
      {works && !gone && (
        <div className="plan-row-actions plan-left">
          {onStart && <Button onClick={() => onStart({ q, hypothesis: hypothesis?.text })}>Start {noun.a}</Button>}
          <Button onClick={onLink}>Link {noun.a}</Button>
        </div>
      )}
    </section>
  );
}

function Investigations({ plan, source }: Pick<QuestionInvestigationsProps, "plan" | "source">): ReactElement {
  const noun = useInvestigationNoun();
  const [all, setAll] = useState(false);
  const { investigations } = plan.question;
  const folds = investigations.length > SHOW_ALL_UP_TO;
  const ordered = workedFirst(investigations);
  return (
    <>
      <ul className="plan-question-links" aria-label={`${noun.head.many} that work it`}>
        {(folds && !all ? ordered.slice(0, FOLDED) : ordered).map((inv) => (
          <li key={inv.id}>
            <Link to={source.boardPath(inv.id)} title={investigationName(inv)}>
              {investigationName(inv)}
            </Link>
            <span className="plan-meta">{workWords(inv)}</span>
          </li>
        ))}
      </ul>
      {folds && (
        <Button size="sm" variant="ghost" className="plan-show-all" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${investigations.length}`}
        </Button>
      )}
    </>
  );
}
