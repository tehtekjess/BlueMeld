// A review's checks, in the coach's panel (SPEC 5): each in words, what it read, and the button that opens the plan's
// own dialog filled in, or why there is nothing to do from here. The first five show, and Show all the rest: a plan
// can raise many (each assumption, hypothesis and requirement).
import { useState, type ReactElement } from "react";
import { ago } from "../format";
import type { PlanCoachRun } from "../types";
import { Button } from "../ui/Button";
import { checkLine, type CheckContext } from "./coachChecks";
import type { PlanDialog } from "./PlanDialogs";

/** How many checks show until Show all. */
const CHECKS_SHOWN = 5;

export interface CoachCheckListProps {
  run: PlanCoachRun;
  ctx: CheckContext;
  /** Open the plan's dialog a check's button names. */
  onAct: (dialog: PlanDialog) => void;
}

/** The checks of a review, with when it was asked for. */
export function CoachCheckList({ run, ctx, onAct }: CoachCheckListProps): ReactElement {
  const [all, setAll] = useState(false);
  const lines = (run.checks ?? []).map((check) => checkLine(ctx, check));
  return (
    <>
      <h3 className="plan-sub">
        Checks <span className="badge">{lines.length}</span>
        <span className="plan-meta plan-coach-when">Reviewed {ago(run.asked_at)}</span>
      </h3>
      {lines.length === 0 ? (
        <p className="plan-none">The checks found nothing to raise.</p>
      ) : (
        <ul className="plan-coach-list" aria-label="Checks">
          {(all ? lines : lines.slice(0, CHECKS_SHOWN)).map((line) => (
            <li key={line.key} className="plan-coach-item">
              <div className="plan-coach-text">{line.text}</div>
              <div className="plan-meta">It read: {line.read}</div>
              {line.act && (
                <Button size="sm" onClick={() => line.act && onAct(line.act.dialog)}>
                  {line.act.label}
                </Button>
              )}
              {line.note && <div className="plan-meta">{line.note}</div>}
            </li>
          ))}
        </ul>
      )}
      {lines.length > CHECKS_SHOWN && (
        <Button size="sm" variant="ghost" className="plan-show-all" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show the first five" : `Show all ${String(lines.length)}`}
        </Button>
      )}
    </>
  );
}
