// The labels on a question of a team's plan: its priority and its status. Each says in words what its colour or its
// icon marks.
import type { ReactElement } from "react";
import { SignalHigh, SignalLow, SignalMedium } from "lucide-react";
import type { PlanLevel, PlanQuestionStatus } from "../types";
import { levelLabel, statusLabel } from "./questions";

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

const STATUS_BADGE: Readonly<Record<PlanQuestionStatus, string>> = {
  open: "badge",
  answered: "badge badge-ok",
  reopened: "badge badge-danger",
};

/** Where a question stands: Open, Answered or Reopened. */
export function StatusBadge({ status }: { status: PlanQuestionStatus }): ReactElement {
  return <span className={STATUS_BADGE[status]}>{statusLabel(status)}</span>;
}
