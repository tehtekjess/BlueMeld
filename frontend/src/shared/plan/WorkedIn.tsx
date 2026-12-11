// The investigations that work a question, on its row of a team's plan (SPEC 2.21).
import { useState, type ReactElement } from "react";
import { Link } from "react-router-dom";
import type { PlanQuestionInvestigation } from "../types";
import { investigationName, workedFirst, workWords } from "./links";
import { useInvestigationNoun } from "./useInvestigationNoun";
import "./plan-links.css";

/** Up to this many show; of more, FOLDED of them do until the rest are asked for, so none is folded away alone. */
const SHOW_ALL_UP_TO = 3;
const FOLDED = 2;

export interface WorkedInProps {
  investigations: readonly PlanQuestionInvestigation[];
  /** An investigation's page, in the area that shows the plan. */
  boardPath: (id: string) => string;
  /** The id of the question's words. */
  textId: string;
}

/** Each a link, with where it stands and its TTP reports; the rest behind a count. Nothing when there are none. */
export function WorkedIn({ investigations, boardPath, textId }: WorkedInProps): ReactElement | null {
  const noun = useInvestigationNoun();
  const [all, setAll] = useState(false);
  const total = investigations.length;
  if (total === 0) return null;
  const folds = total > SHOW_ALL_UP_TO;
  const ordered = workedFirst(investigations);
  const shown = folds && !all ? ordered.slice(0, FOLDED) : ordered;
  return (
    <div className="plan-worked">
      <span className="plan-q-label">{total === 1 ? noun.head.one : noun.head.many}:</span>
      <ul className="plan-worked-list" aria-label={`${noun.head.many} that work it`}>
        {shown.map((inv) => (
          <li key={inv.id} className="plan-worked-one">
            <Link to={boardPath(inv.id)} className="plan-worked-link" title={investigationName(inv)}>
              {investigationName(inv)}
            </Link>
            <span className="plan-meta">{workWords(inv)}</span>
          </li>
        ))}
      </ul>
      {folds && (
        <button
          type="button"
          className="plan-link-button"
          aria-expanded={all}
          aria-describedby={textId}
          onClick={() => setAll(!all)}
        >
          {all ? "Show fewer" : `and ${total - FOLDED} more`}
        </button>
      )}
    </div>
  );
}
