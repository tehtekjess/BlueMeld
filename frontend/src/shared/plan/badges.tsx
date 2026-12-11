// The labels on a question of a team's plan: its priority and its status. Each says in words what its colour or its
// icon marks.
import type { ReactElement } from "react";
import { SignalHigh, SignalLow, SignalMedium } from "lucide-react";
import type { PlanLevel } from "../types";
import { levelLabel, standingLabel, type QuestionStanding } from "./questions";

const LEVEL_ICON: Readonly<Record<PlanLevel, ReactElement>> = {
  high: <SignalHigh size={14} aria-hidden />,
  medium: <SignalMedium size={14} aria-hidden />,
  low: <SignalLow size={14} aria-hidden />,
};

/** "High", "Medium" or "Low", with signal bars. */
export function PriorityTag({ level }: { level: PlanLevel }): ReactElement {
  return (
    <span className="plan-pri">
      {LEVEL_ICON[level]}
      {levelLabel(level)}
    </span>
  );
}

const STATUS_BADGE: Readonly<Record<QuestionStanding, string>> = {
  open: "badge",
  working: "badge badge-info",
  answered: "badge badge-ok",
  reopened: "badge badge-danger",
};

/** Where a question stands: Open, In progress, Answered or Reopened. */
export function StatusBadge({ status }: { status: QuestionStanding }): ReactElement {
  return <span className={STATUS_BADGE[status]}>{standingLabel(status)}</span>;
}
