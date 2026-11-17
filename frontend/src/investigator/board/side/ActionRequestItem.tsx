// One action request in the Summary tab: its status, target, and history.
import { useState, type ReactElement } from "react";
import { SystemPill } from "@shared/board/SystemPill";
import { Button } from "@shared/ui/Button";
import { fmtTime } from "@shared/format";
import type { ActionRequest, HistoryItem } from "@shared/types";

/** The status badge's colour; any other status is in progress ("badge-info"). */
const STATUS_BADGE: Readonly<Record<string, string>> = {
  executed: "badge-ok",
  failed: "badge-danger",
  denied: "badge-danger",
  declined: "badge-danger",
  returned: "badge-warn",
};

function Target({ ar, onSystem }: { ar: ActionRequest; onSystem?: (id: string) => void }): ReactElement {
  const sys = ar.target_system;
  if (!sys) return <span className="mono small">{ar.target}</span>;
  return <SystemPill s={sys} onClick={onSystem ? () => onSystem(sys.id) : undefined} />;
}

/** Why the Intel cell returned the request, and the way to resubmit it. */
function ReturnedNote({ note, onResubmit }: { note: string; onResubmit?: () => void }): ReactElement {
  return (
    <div className="callout callout-warn small" style={{ marginTop: 4 }}>
      {note}
      {onResubmit && (
        <Button size="sm" onClick={onResubmit} style={{ marginLeft: "auto" }}>
          Add evidence and resubmit
        </Button>
      )}
    </div>
  );
}

function History({ items }: { items: HistoryItem[] }): ReactElement {
  return (
    <ol className="ar-history">
      {items.map((h, i) => (
        // the history only grows: an entry's place is its identity
        <li key={i}>
          <span className="muted tiny">{fmtTime(h.at, { seconds: true })}</span> <b className="small">{h.action}</b>{" "}
          <span className="small">by {h.by_name}</span>
          {h.note && <div className="small muted">{h.note}</div>}
        </li>
      ))}
    </ol>
  );
}

interface HeadProps {
  ar: ActionRequest;
  onSystem?: (id: string) => void;
  open: boolean;
  onToggle: () => void;
}

/** Status, urgency, the action, its target, and the History toggle. */
function Head({ ar, onSystem, open, onToggle }: HeadProps): ReactElement {
  return (
    <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
      <span className={`badge ${STATUS_BADGE[ar.status] ?? "badge-info"}`}>{ar.status}</span>
      {ar.urgency === "urgent" && <span className="badge badge-danger">urgent</span>}
      <b className="small">{ar.action_type?.label || "Action"}</b>
      <Target ar={ar} onSystem={onSystem} />
      <span className="spacer" />
      <button className="linklike small" onClick={onToggle}>
        {open ? "Hide" : "History"}
      </button>
    </div>
  );
}

export interface ActionRequestItemProps {
  ar: ActionRequest;
  /** Offered when the request was returned with a note. */
  onResubmit?: () => void;
  onSystem?: (id: string) => void;
}

/** An action request: status, urgency, action, target, notes, and its history on request. */
export function ActionRequestItem({ ar, onResubmit, onSystem }: ActionRequestItemProps): ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <div className="ar-item">
      <Head ar={ar} onSystem={onSystem} open={open} onToggle={() => setOpen(!open)} />
      {ar.approved_scope && <div className="small">Approved with a narrower scope: {ar.approved_scope}</div>}
      {ar.status === "returned" && ar.intel_note && <ReturnedNote note={ar.intel_note} onResubmit={onResubmit} />}
      {ar.outcome && <div className="small muted">{ar.outcome}</div>}
      {open && <History items={ar.history} />}
    </div>
  );
}
