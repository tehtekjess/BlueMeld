import { useState, type ReactElement } from "react";
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, ShieldCheck, XCircle } from "lucide-react";
import { authoritySentence, wroteRequest } from "@shared/actions/authority";
import { useMe } from "@shared/auth";
import { ago, fmtTime } from "@shared/format";
import { TeamBadge } from "@shared/teams";
import type { ActionRequest } from "@shared/types";
import { Button } from "@shared/ui/Button";
import { cx } from "@shared/ui/cx";
import { AR_STATUS, OPEN_AR_STATUSES } from "../constants";
import { ArEvidence } from "./ArEvidence";
import { ArTarget } from "./ArTarget";

/** Who the executor group is to the request: where the task goes, until the outcome is recorded. */
const EXECUTOR_TERM: Readonly<Record<string, string>> = { executed: "Executed by", failed: "Failed by" };

/** Management's two decisions on an endorsed request. */
export type ArDecision = "approve" | "deny";

interface ArCardProps {
  a: ActionRequest;
  /** The organization's name for the Intel cell. */
  intelLabel: string;
}

interface ArCardActionProps extends ArCardProps {
  /** Opens the Approve or Deny dialog, which the page holds so it outlives this card leaving the list. */
  onDecide: (decision: ArDecision) => void;
}

/** One action request: what, on what, why, its progress, evidence and history, and Approve/Deny. */
export function ArCard({ a, intelLabel, onDecide }: ArCardActionProps): ReactElement {
  const urgent = isOpenUrgent(a);
  return (
    <article className={cx("panel mg-ar", urgent && "urgent", a.status === "endorsed" && "awaiting")}>
      <ArHeader a={a} intelLabel={intelLabel} urgent={urgent} />
      <div className="mg-ar-what">
        <div className="mg-ar-action">
          {a.action_type?.label || "Action"}
          {a.action_type?.platform && <span className="muted small"> · {a.action_type.platform}</span>}
        </div>
        <ArTarget a={a} />
      </div>
      <ArFacts a={a} />
      <ArProgress a={a} intelLabel={intelLabel} />
      <ArDetails a={a} />
      <ArFooter a={a} onDecide={onDecide} />
    </article>
  );
}

/** Approve and Deny on an endorsed request, unless the reader raised it (SPEC 2.9: someone else decides then). */
function ArFooter({
  a,
  onDecide,
}: {
  a: ActionRequest;
  onDecide: (decision: ArDecision) => void;
}): ReactElement | null {
  const me = useMe();
  if (a.status !== "endorsed") return null;
  if (!me.org.allow_self_approval && wroteRequest(a, me.user.id))
    return <footer className="mg-ar-foot muted small">You raised this request: someone else decides on it.</footer>;
  return (
    <footer className="mg-ar-foot">
      <Button variant="primary" icon={<CheckCircle2 size={16} />} onClick={() => onDecide("approve")}>
        Approve
      </Button>
      <Button icon={<XCircle size={16} />} onClick={() => onDecide("deny")}>
        Deny
      </Button>
    </footer>
  );
}

interface ArHeaderProps extends ArCardProps {
  /** Shows the URGENT pill (isOpenUrgent). */
  urgent: boolean;
}

/** Urgent and still open: only then is a request marked URGENT, as in the Intel console and the Gold tasks. */
function isOpenUrgent(a: ActionRequest): boolean {
  return a.urgency === "urgent" && OPEN_AR_STATUSES.includes(a.status);
}

function ArHeader({ a, intelLabel, urgent }: ArHeaderProps): ReactElement {
  const st = AR_STATUS[a.status] ?? { label: a.status, cls: "" };
  return (
    <header className="mg-ar-head">
      {urgent && (
        <span className="urgent-pill">
          <AlertTriangle size={14} /> URGENT
        </span>
      )}
      <span className={cx("badge", st.cls)}>{st.label.replace("Intel cell", intelLabel)}</span>
      <TeamBadge workspaceId={a.investigation?.workspace_id} name={a.workspace_name} />
      <span className="muted small grow">
        {a.investigation ? `#${a.investigation.number} ${a.investigation.title}` : ""}
      </span>
      <span className="muted small nowrap" title={fmtTime(a.raised_at)}>
        raised {ago(a.raised_at)}
      </span>
    </header>
  );
}

function ArFacts({ a }: { a: ActionRequest }): ReactElement {
  return (
    <dl className="kv mg-ar-kv">
      <dt>Requested scope</dt>
      <dd>{a.scope || <span className="muted">not specified</span>}</dd>
      {a.approved_scope && (
        <>
          <dt>Approved scope</dt>
          <dd>
            <b>{a.approved_scope}</b>
          </dd>
        </>
      )}
      <dt>Why</dt>
      <dd>{a.justification || <span className="muted">no justification given</span>}</dd>
      <dt>Raised by</dt>
      <dd>{a.raised_by_name || "—"}</dd>
      {/* the executor group is where the task goes; it has executed only once the outcome is recorded */}
      <dt>{EXECUTOR_TERM[a.status] ?? "Routed to"}</dt>
      <dd>{a.executor_group}</dd>
    </dl>
  );
}

/** Endorsement by the Intel cell, Management's decision, and the outcome, as far as they got. */
function ArProgress({ a, intelLabel }: ArCardProps): ReactElement {
  return (
    <>
      {a.endorsed_at && (
        <div className="mg-endorse">
          <ShieldCheck size={16} />
          <div>
            <b>Endorsed by {a.endorsed_by_name || intelLabel}</b>{" "}
            <span className="muted small">{fmtTime(a.endorsed_at)}</span>
            {a.intel_note && <div>{a.intel_note}</div>}
          </div>
        </div>
      )}
      {a.decided_at && (
        <div className="small">
          {a.status === "denied" ? "Denied" : "Approved"} by {a.decided_by_name} {fmtTime(a.decided_at)}
          {authoritySentence(a.authority) && <>, {authoritySentence(a.authority)}</>}
          {a.decision_note && <> — {a.decision_note}</>}
        </div>
      )}
      {a.executed_at && <ArOutcome a={a} at={a.executed_at} />}
    </>
  );
}

/** Executed or failed, by whom and when, and what happened. */
function ArOutcome({ a, at }: { a: ActionRequest; at: string }): ReactElement {
  const failed = a.status === "failed";
  return (
    <div className={cx("small", failed ? "mg-danger-text" : "mg-ok-text")}>
      {failed ? "Failed" : "Executed"} by {a.executed_by_name} {fmtTime(at)}
      {a.outcome && <> — {a.outcome}</>}
    </div>
  );
}

/** The Evidence and History toggles and the lists they open. */
function ArDetails({ a }: { a: ActionRequest }): ReactElement {
  const [showEv, setShowEv] = useState(false);
  const [showHist, setShowHist] = useState(false);
  return (
    <>
      <div className="mg-ar-toggles">
        {!!a.evidence?.length && (
          <button className="btn btn-ghost btn-sm" onClick={() => setShowEv((x) => !x)} aria-expanded={showEv}>
            <Chevron open={showEv} /> Evidence ({a.evidence.length})
          </button>
        )}
        <button className="btn btn-ghost btn-sm" onClick={() => setShowHist((x) => !x)} aria-expanded={showHist}>
          <Chevron open={showHist} /> History ({a.history.length})
        </button>
      </div>
      {showEv && <ArEvidence evidence={a.evidence ?? []} />}
      {showHist && (
        <ol className="mg-ar-history">
          {a.history.map((h, i) => (
            <li key={i}>
              <span className="muted tiny nowrap">{fmtTime(h.at)}</span> <b>{h.action}</b> by {h.by_name}
              {h.note && <div className="small muted">{h.note}</div>}
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

function Chevron({ open }: { open: boolean }): ReactElement {
  return open ? <ChevronDown size={14} /> : <ChevronRight size={14} />;
}
