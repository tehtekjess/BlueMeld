import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import { ExternalLink, ShieldCheck } from "lucide-react";
import { authoritySentence } from "@shared/actions/authority";
import { useLabels } from "@shared/auth";
import { fmtTime } from "@shared/format";
import type { ActionRequest } from "@shared/types";

/** A task's paper trail: who approved it, who endorsed it, why it was raised, and from which investigation. */
export function TaskDetails({ t }: { t: ActionRequest }): ReactElement {
  return (
    <dl className="kv gd-kv">
      <dt>Approved by</dt>
      <dd>
        {t.decided_by_name || "—"} <span className="muted small">{fmtTime(t.decided_at)}</span>
        {authoritySentence(t.authority) && <div className="small">{authoritySentence(t.authority)}</div>}
        {t.decision_note && <div className="small">{t.decision_note}</div>}
      </dd>
      {t.endorsed_at && <Endorsement t={t} endorsedAt={t.endorsed_at} />}
      <dt>Why</dt>
      <dd>{t.justification || <span className="muted">—</span>}</dd>
      <dt>Investigation</dt>
      <dd>
        {t.investigation ? (
          <Link to={`/b/${t.investigation.id}`}>
            <ExternalLink size={12} /> {t.workspace_name} · #{t.investigation.number} {t.investigation.title}
          </Link>
        ) : (
          "—"
        )}
        <div className="muted small">raised by {t.raised_by_name}</div>
      </dd>
    </dl>
  );
}

function Endorsement({ t, endorsedAt }: { t: ActionRequest; endorsedAt: string }): ReactElement {
  const labels = useLabels();
  return (
    <>
      <dt>Endorsed by</dt>
      <dd>
        <span className="row-wrap">
          <ShieldCheck size={14} className="gd-intel-icon" /> {t.endorsed_by_name} ({labels.intel_cell || "Intel cell"}){" "}
          <span className="muted small">{fmtTime(endorsedAt)}</span>
        </span>
        {t.intel_note && <div className="small">{t.intel_note}</div>}
      </dd>
    </>
  );
}
