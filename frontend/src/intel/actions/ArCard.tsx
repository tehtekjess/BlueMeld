import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, Check, CheckCircle2, CornerUpLeft, X } from "lucide-react";
import { authoritySentence, wroteRequest } from "@shared/actions/authority";
import { useMe } from "@shared/auth";
import { ago, fmtTime } from "@shared/format";
import { Button } from "@shared/ui/Button";
import { cx } from "@shared/ui/cx";
import { evidenceUrl } from "@shared/board/evidence";
import { SystemPill } from "@shared/board/SystemPill";
import type { ActionRequest } from "@shared/types";
import { arStatusClass } from "../common/status";
import { OPEN_ACTION_STATUSES } from "../constants";
import type { DecisionKind } from "./DecisionModal";

/** Characters of a pasted evidence excerpt shown on the card. */
const EVIDENCE_EXCERPT_CHARS = 1500;

type ArEvidenceItem = NonNullable<ActionRequest["evidence"]>[number];

interface ArCardProps {
  ar: ActionRequest;
  onDecide: (kind: DecisionKind) => void;
  /** Approve the urgent request now, as the Intel lead (only when the lead may: `canApproveNow`). */
  onApproveNow?: () => void;
}

/** One action request: what, where and why, its evidence, its history, and the decision buttons
 * while it waits for endorsement. */
export function ArCard({ ar, onDecide, onApproveNow }: ArCardProps): ReactElement {
  const urgent = ar.urgency === "urgent" && OPEN_ACTION_STATUSES.includes(ar.status);
  return (
    <article className={cx("panel ar-card", urgent && "urgent")}>
      <div className="ar-body">
        <div className="ar-main">
          <div className="row-wrap">
            {urgent && (
              <span className="urgent-pill">
                <AlertTriangle size={14} /> URGENT · raised {ago(ar.raised_at)}
              </span>
            )}
            <span className={`badge ${arStatusClass(ar.status)}`}>{ar.status}</span>
            <h3 className="ar-title">
              {ar.action_type?.label || "Action"} on{" "}
              {ar.target_system ? <SystemPill s={ar.target_system} /> : <span className="mono">{ar.target}</span>}
            </h3>
          </div>
          <ArRouting ar={ar} />
          <ArFacts ar={ar} />
          {!!ar.evidence?.length && (
            <div className="ar-evidence">
              <div className="section-title">Evidence ({ar.evidence.length})</div>
              {ar.evidence.map((e) => (
                <ArEvidence key={e.id} e={e} />
              ))}
            </div>
          )}
        </div>
        <ArSide ar={ar} onDecide={onDecide} onApproveNow={onApproveNow} />
      </div>
    </article>
  );
}

/** Platform, executor group, workspace, investigation and report. */
function ArRouting({ ar }: { ar: ActionRequest }): ReactElement {
  return (
    <div className="muted small">
      {ar.action_type?.platform && <>{ar.action_type.platform} · </>}routed to <b>{ar.executor_group}</b> ·{" "}
      {ar.workspace_name} ·{" "}
      {ar.investigation && (
        <Link to={`/b/${ar.investigation.id}`}>
          #{ar.investigation.number} {ar.investigation.title}
        </Link>
      )}
      {ar.ttp_report_id && (
        <>
          {" "}
          · <Link to={`/t/${ar.ttp_report_id}`}>the TTP report behind it</Link>
        </>
      )}
    </div>
  );
}

function ArFacts({ ar }: { ar: ActionRequest }): ReactElement {
  return (
    <dl className="kv ar-kv">
      {ar.target_system && (
        <>
          <dt>Target</dt>
          <dd>
            <ArTarget ar={ar} system={ar.target_system} />
          </dd>
        </>
      )}
      <Fact term="Scope" value={ar.scope} />
      <Fact term="Approved scope" value={ar.approved_scope} />
      <dt>Justification</dt>
      <dd style={{ whiteSpace: "pre-wrap" }}>{ar.justification || <span className="muted">(none given)</span>}</dd>
      <dt>Raised</dt>
      <dd>
        {ar.raised_by_name} · <span title={fmtTime(ar.raised_at, { seconds: true })}>{ago(ar.raised_at)}</span>
      </dd>
      <Fact term="Intel note" value={ar.intel_note} />
      <Fact term="Authority" value={authoritySentence(ar.authority)} />
      <Fact term="Decision note" value={ar.decision_note} />
      <Fact term="Outcome" value={ar.outcome} />
    </dl>
  );
}

/** A term and its value, or nothing when the value is empty. */
function Fact({ term, value }: { term: string; value: string | null | undefined }): ReactElement | null {
  if (!value) return null;
  return (
    <>
      <dt>{term}</dt>
      <dd>{value}</dd>
    </>
  );
}

function ArTarget({
  ar,
  system,
}: {
  ar: ActionRequest;
  system: NonNullable<ActionRequest["target_system"]>;
}): ReactElement {
  return (
    <>
      <span className="row-wrap" style={{ gap: 6 }}>
        <SystemPill s={system} />
        <span className={`badge band-badge band-${system.band}`}>{system.band} space</span>
        {system.role && <span>{system.role}</span>}
      </span>
      {system.identifiers.length > 0 && <div className="mono tiny muted">{system.identifiers.join(" · ")}</div>}
      {ar.target && ar.target !== system.label && (
        <div className="small muted">
          Requested target: <span className="mono">{ar.target}</span>
        </div>
      )}
    </>
  );
}

function ArEvidence({ e }: { e: ArEvidenceItem }): ReactElement {
  return (
    <div className="ar-ev">
      <div className="small">{e.caption || e.filename || e.id}</div>
      <ArEvidenceBody e={e} />
    </div>
  );
}

/** The image, the excerpt, or a tombstone note. */
function ArEvidenceBody({ e }: { e: ArEvidenceItem }): ReactElement | null {
  if (e.kind === "image" && !e.tombstoned)
    return (
      <a href={evidenceUrl(e.id)} target="_blank" rel="noreferrer">
        <img src={evidenceUrl(e.id)} alt={e.caption || ""} className="ar-img" />
      </a>
    );
  if (e.text) return <pre className="card-pre">{e.text.slice(0, EVIDENCE_EXCERPT_CHARS)}</pre>;
  if (e.tombstoned) return <div className="muted small">tombstoned</div>;
  return null;
}

/** The decision buttons (while raised) and the request's history. */
function ArSide({ ar, onDecide, onApproveNow }: ArCardProps): ReactElement {
  const me = useMe();
  // whoever raised or resubmitted a request decides nothing on it, unless the organization allows it (SPEC 2.9)
  const own = !me.org.allow_self_approval && wroteRequest(ar, me.user.id);
  return (
    <aside className="ar-side">
      {ar.status === "raised" && own && (
        <p className="muted small">You raised this request: someone else decides on it.</p>
      )}
      {ar.status === "raised" && !own && (
        <div className="col" style={{ gap: 6 }}>
          {onApproveNow && (
            <Button variant="danger" icon={<CheckCircle2 size={14} />} onClick={onApproveNow}>
              Approve now
            </Button>
          )}
          <Button variant="primary" icon={<Check size={14} />} onClick={() => onDecide("endorse")}>
            Endorse
          </Button>
          <Button icon={<CornerUpLeft size={14} />} onClick={() => onDecide("return")}>
            Return for evidence
          </Button>
          <Button variant="ghost" icon={<X size={14} />} onClick={() => onDecide("decline")}>
            Decline
          </Button>
        </div>
      )}
      <div className="section-title" style={{ marginTop: 10 }}>
        History
      </div>
      <ol className="ar-history">
        {ar.history.map((h, i) => (
          <li key={i}>
            <b>{h.action}</b> <span className="muted">by {h.by_name}</span>
            <div className="muted tiny">{fmtTime(h.at, { seconds: true })}</div>
            {h.note && <div className="small">{h.note}</div>}
          </li>
        ))}
      </ol>
    </aside>
  );
}
