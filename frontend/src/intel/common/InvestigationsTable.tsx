import type { ReactElement, ReactNode } from "react";
import { Link } from "react-router-dom";
import { useLabels } from "@shared/auth";
import { ago, fmtTime } from "@shared/format";
import { StatusPill } from "@shared/ui/StatusPill";
import type { Investigation } from "@shared/types";

interface InvestigationsTableProps {
  rows: Investigation[];
  /** Shown instead of the table when there are no rows. */
  empty?: ReactNode;
}

/** Investigation list rows (GET /intel/investigations). */
export function InvestigationsTable({ rows, empty }: InvestigationsTableProps): ReactElement {
  const labels = useLabels();
  if (!rows.length) return <>{empty}</>;
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>Investigation</th>
            <th>{labels.workspace || "Workspace"}</th>
            <th>Status</th>
            <th>TTP reports</th>
            <th className="num">Observables</th>
            <th className="num">Events</th>
            <th>Activity</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <InvestigationRow key={r.id} r={r} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function InvestigationRow({ r }: { r: Investigation }): ReactElement {
  return (
    <tr>
      <td style={{ minWidth: 240 }}>
        <Link to={`/b/${r.id}`} className="board-link">
          <span className="muted mono small">#{r.number}</span> {r.title}
        </Link>
        {r.hypothesis && (
          <div className="muted small ellipsis" style={{ maxWidth: 420 }}>
            {r.hypothesis}
          </div>
        )}
      </td>
      <td className="nowrap">{r.workspace_name}</td>
      <td className="nowrap">
        <StatusPill status={r.status} />
        {!!r.pending_action_requests && (
          <div>
            <span className="badge badge-danger">
              {r.pending_action_requests} action{r.pending_action_requests > 1 ? "s" : ""}
            </span>
          </div>
        )}
      </td>
      <td className="small">
        <TtpCounts c={r.ttp_counts} />
      </td>
      <td className="num">{r.observable_count ?? 0}</td>
      <td className="num">{r.event_count ?? 0}</td>
      <td className="nowrap small muted" title={fmtTime(r.last_activity_at)}>
        {ago(r.last_activity_at)}
      </td>
    </tr>
  );
}

function TtpCounts({ c }: { c: Investigation["ttp_counts"] }): ReactElement {
  return (
    <>
      {c?.total ? (
        <div className="row-wrap" style={{ gap: 4 }}>
          <span className="badge">{c.total}</span>
          {!!c.under_review && <span className="badge badge-intel">{c.under_review} in review</span>}
          {!!c.accepted && <span className="badge badge-ok">{c.accepted} accepted</span>}
          {!!c.returned && <span className="badge badge-warn">{c.returned} returned</span>}
          {!!c.draft && <span className="badge badge-outline">{c.draft} draft</span>}
        </div>
      ) : (
        <span className="faint">none</span>
      )}
      {c && c.techniques.length > 0 && (
        <div className="mono tiny muted ellipsis" style={{ maxWidth: 240 }}>
          {c.techniques.join(" · ")}
        </div>
      )}
    </>
  );
}
