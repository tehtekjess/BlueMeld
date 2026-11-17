import type { ReactElement } from "react";
import { AlertTriangle, CheckCircle2, XCircle } from "lucide-react";
import { useLabels } from "@shared/auth";
import { ago, fmtTime } from "@shared/format";
import type { ActionRequest } from "@shared/types";
import { Button } from "@shared/ui/Button";
import { cx } from "@shared/ui/cx";
import { TaskDetails } from "./TaskDetails";
import { TaskTarget } from "./TaskTarget";

interface Badge {
  label: string;
  cls: string;
}

const TASK_STATUS: Readonly<Record<string, Badge>> = {
  approved: { label: "To do", cls: "badge-accent" },
  executed: { label: "Executed", cls: "badge-ok" },
};
const FAILED_STATUS: Badge = { label: "Failed", cls: "badge-danger" };

/** The two outcomes an executor records. */
export type TaskOutcomeKind = "executed" | "failed";

interface TaskCardProps {
  t: ActionRequest;
  /** Opens the outcome dialog, which the page holds so it outlives this card leaving the To do list. */
  onRecord: (kind: TaskOutcomeKind) => void;
}

/** One task: what to do, on which target and scope, who approved it and why, and its outcome or the
 * buttons to record one. */
export function TaskCard({ t, onRecord }: TaskCardProps): ReactElement {
  const isTodo = t.status === "approved";
  const urgent = t.urgency === "urgent" && isTodo;
  return (
    <article className={cx("panel gd-task", urgent && "urgent", t.status)}>
      <TaskHead t={t} urgent={urgent} />
      <div className="gd-task-what">
        <div className="gd-task-action">
          {t.action_type?.label || "Action"}
          {t.action_type?.platform && <span className="muted"> · {t.action_type.platform}</span>}
        </div>
        <TaskTarget t={t} />
      </div>
      <TaskScope t={t} />
      <TaskDetails t={t} />
      {!isTodo && <TaskOutcome t={t} />}
      {isTodo && (
        <footer className="gd-task-foot">
          <Button variant="primary" icon={<CheckCircle2 size={16} />} onClick={() => onRecord("executed")}>
            Mark executed
          </Button>
          <Button icon={<XCircle size={16} />} onClick={() => onRecord("failed")}>
            Mark failed
          </Button>
        </footer>
      )}
    </article>
  );
}

/** The task's header; `urgent` (an urgent task still to do) adds the URGENT pill. */
function TaskHead({ t, urgent }: { t: ActionRequest; urgent: boolean }): ReactElement {
  const status = TASK_STATUS[t.status] ?? FAILED_STATUS;
  return (
    <header className="gd-task-head">
      {urgent && (
        <span className="urgent-pill">
          <AlertTriangle size={13} /> URGENT
        </span>
      )}
      <span className={cx("badge", status.cls)}>{status.label}</span>
      <span className="badge badge-outline">{t.executor_group}</span>
      <span className="spacer" />
      <span className="muted small nowrap" title={fmtTime(t.decided_at)}>
        approved {ago(t.decided_at)}
      </span>
    </header>
  );
}

/** The scope to act within; highlighted when Management approved less than was requested. */
function TaskScope({ t }: { t: ActionRequest }): ReactElement {
  const labels = useLabels();
  const narrowed = !!t.approved_scope && t.approved_scope.trim() !== (t.scope || "").trim();
  return (
    <div className={cx("gd-scope", narrowed && "narrowed")}>
      <div className="label">{narrowed ? `Scope narrowed by ${labels.management || "Management"}` : "Scope"}</div>
      <div className="gd-scope-text">{t.approved_scope || t.scope || <span className="muted">not specified</span>}</div>
      {narrowed && (
        <div className="small muted">
          Requested: <s>{t.scope}</s>
        </div>
      )}
    </div>
  );
}

/** A recorded outcome: executed or failed, by whom and when, with the executor's notes. */
function TaskOutcome({ t }: { t: ActionRequest }): ReactElement {
  const executed = t.status === "executed";
  return (
    <div className={cx("gd-outcome", t.status)}>
      {executed ? <CheckCircle2 size={16} /> : <XCircle size={16} />}
      <div>
        <b>{executed ? "Executed" : "Failed"}</b> by {t.executed_by_name}{" "}
        <span className="muted small">{fmtTime(t.executed_at)}</span>
        {t.outcome && <div>{t.outcome}</div>}
      </div>
    </div>
  );
}
