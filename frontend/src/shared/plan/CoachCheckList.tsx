// A review's checks, in the coach's panel (SPEC 5): each in words, what it read, and the button that opens the plan's
// own dialog filled in, or why there is nothing to do from here. The open ones come first, and only they count; one
// the plan has answered since the review, or that is about something gone from it, follows, marked and muted. The
// first five show, and Show all the rest: a plan can raise many (each assumption, hypothesis and requirement).
import { useLayoutEffect, useRef, useState, type ReactElement } from "react";
import { CheckCircle2, CircleSlash } from "lucide-react";
import { ago } from "../format";
import type { PlanCoachRun } from "../types";
import { Button } from "../ui/Button";
import { cx } from "../ui/cx";
import { checkLine, type CheckContext, type CheckLine } from "./coachChecks";
import type { PlanDialog } from "./PlanDialogs";

/** How many checks show until Show all. */
const CHECKS_SHOWN = 5;

export interface CoachCheckListProps {
  run: PlanCoachRun;
  ctx: CheckContext;
  /** Open the plan's dialog a check's button names, from the check (its key). */
  onAct: (dialog: PlanDialog, from: string) => void;
}

/** The checks in the order the panel shows them: the open ones, then those done or gone, each in the review's order. */
export function orderedChecks(run: PlanCoachRun, ctx: CheckContext): CheckLine[] {
  const lines = (run.checks ?? []).map((check) => checkLine(ctx, check));
  return [...lines.filter((l) => l.state === "open"), ...lines.filter((l) => l.state !== "open")];
}

/** The checks of a review, how many are still open, and when it was asked for. */
export function CoachCheckList({ run, ctx, onAct }: CoachCheckListProps): ReactElement {
  const [all, setAll] = useState(false);
  const lines = orderedChecks(run, ctx);
  const open = lines.filter((l) => l.state === "open").length;
  return (
    <>
      <h3 className="plan-sub">
        Checks <span className="badge">{open}</span>
        <span className="plan-meta plan-coach-when">Reviewed {ago(run.asked_at)}</span>
      </h3>
      {lines.length === 0 ? (
        <p className="plan-none">The checks found nothing to raise.</p>
      ) : (
        <ul className="plan-coach-list" aria-label="Checks">
          {(all ? lines : lines.slice(0, CHECKS_SHOWN)).map((line) => (
            <CheckItem key={line.key} line={line} onAct={onAct} />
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

/** One check. When its button goes (the reader did what it asked, from the dialog it opened) while the focus is
 * lost, the focus comes to the check itself, which says what became of it. */
function CheckItem({ line, onAct }: { line: CheckLine; onAct: CoachCheckListProps["onAct"] }): ReactElement {
  const item = useRef<HTMLLIElement>(null);
  const acts = line.act !== null;
  const acted = useRef(acts);
  useLayoutEffect(() => {
    const lost = !document.activeElement || document.activeElement === document.body;
    if (acted.current && !acts && lost) item.current?.focus();
    acted.current = acts;
  }, [acts]);
  const settled = line.state !== "open";
  return (
    <li
      ref={item}
      tabIndex={-1}
      data-check={line.key}
      className={cx("plan-coach-item", settled && "plan-coach-settled")}
    >
      <div className="plan-coach-text">{line.text}</div>
      <div className="plan-meta">It read: {line.read}</div>
      {line.act && (
        <Button size="sm" onClick={() => line.act && onAct(line.act.dialog, line.key)}>
          {line.act.label}
        </Button>
      )}
      {line.note && (
        <div className="plan-meta plan-coach-now">
          {line.state === "done" && <CheckCircle2 size={13} aria-hidden className="plan-coach-done-icon" />}
          {line.state === "gone" && <CircleSlash size={13} aria-hidden />}
          <span>
            {line.state === "done" && <span className="sr-only">Done: </span>}
            {line.note}
          </span>
        </div>
      )}
    </li>
  );
}
