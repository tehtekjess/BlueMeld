import { useId, useState, type ReactElement } from "react";
import { Link } from "react-router-dom";
import type { BoardPlanQuestion, BoardPlanRow } from "../types";
import type { PlanSource } from "./listData";
import { rowPath } from "./planPlace";
import { statusFrom, statusLook, type Look } from "./techState";

/** Up to this many show; of more, FOLDED of them do until all are asked for, so none is folded away alone. */
const SHOW_ALL_UP_TO = 4;
const FOLDED = 3;

export interface WorkedRowsProps {
  q: BoardPlanQuestion;
  source: PlanSource;
  /** The id of the question's words. */
  textId: string;
}

function lookOf(r: BoardPlanRow): Look {
  return statusLook(statusFrom(r.answered, r.outcomes));
}

/** The technical questions of a question's investigation plan that an investigation works: each a link to its row there,
 * with its place, and where it stands. */
export function WorkedRows({ q, source, textId }: WorkedRowsProps): ReactElement | null {
  const labelId = useId();
  const [all, setAll] = useState(false);
  const rows = q.worked_rows;
  if (rows.length === 0) return null;
  const folds = rows.length > SHOW_ALL_UP_TO;
  return (
    <div className="plan-served-rows">
      <span className="plan-meta" id={labelId}>
        Technical {rows.length === 1 ? "question" : "questions"} worked here:
      </span>
      <ul aria-labelledby={labelId} aria-describedby={textId}>
        {(folds && !all ? rows.slice(0, FOLDED) : rows).map((r) => (
          <li key={r.id}>
            <span className="plan-tech-n" aria-hidden>
              {r.number}
            </span>
            <Link to={rowPath(source.at, q.id, r.id)} title={r.text} className="plan-served-row-words">
              {r.text}
            </Link>
            <span className={lookOf(r).badge}>{lookOf(r).label}</span>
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
          {all ? "Show fewer" : `and ${rows.length - FOLDED} more`}
        </button>
      )}
    </div>
  );
}
