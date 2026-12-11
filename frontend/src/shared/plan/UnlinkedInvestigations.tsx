import { useState, type ReactElement } from "react";
import { Link } from "react-router-dom";
import type { PlanInvestigation } from "../types";
import { Button } from "../ui/Button";
import { investigationName, stateLabel } from "./links";
import { useInvestigationNoun } from "./useInvestigationNoun";
import "./plan-links.css";

/** The ones the list shows before Show all. */
const SHOWN = 5;

const TITLE_ID = "plan-unlinked-title";

export interface UnlinkedInvestigationsProps {
  investigations: readonly PlanInvestigation[];
  /** An investigation's page, in the area that shows the plan. */
  boardPath: (id: string) => string;
  /** Link one to a question; none for a reader who doesn't, and while the plan has no question to link it to. */
  onLink: ((inv: PlanInvestigation) => void) | undefined;
}

/** The team's investigations being worked that serve no question on the plan. Nothing shows when there are none. */
export function UnlinkedInvestigations(props: UnlinkedInvestigationsProps): ReactElement | null {
  const { investigations } = props;
  const noun = useInvestigationNoun();
  const [all, setAll] = useState(false);
  const total = investigations.length;
  if (total === 0) return null;
  return (
    <section className="plan-unlinked" aria-labelledby={TITLE_ID} data-keeps-focus="unlinked">
      <div className="plan-section-head">
        <h2 id={TITLE_ID} tabIndex={-1}>
          {noun.head.many} not linked to a question
        </h2>
        <span className="badge">{total}</span>
      </div>
      <ul className="panel plan-unlinked-list" aria-labelledby={TITLE_ID}>
        {(all ? investigations : investigations.slice(0, SHOWN)).map((inv) => (
          <Unlinked key={inv.id} inv={inv} {...props} />
        ))}
      </ul>
      {total > SHOWN && (
        <Button size="sm" variant="ghost" className="plan-show-all" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${total}`}
        </Button>
      )}
    </section>
  );
}

function Unlinked({ inv, boardPath, onLink }: UnlinkedInvestigationsProps & { inv: PlanInvestigation }): ReactElement {
  const nameId = `plan-unlinked-${inv.id}`;
  return (
    <li className="plan-unlinked-item">
      <Link id={nameId} to={boardPath(inv.id)} className="plan-unlinked-name">
        {investigationName(inv)}
      </Link>
      <span className="plan-meta">{stateLabel(inv)}</span>
      {onLink && (
        <Button size="sm" aria-describedby={nameId} onClick={() => onLink(inv)}>
          Link to a question
        </Button>
      )}
    </li>
  );
}
