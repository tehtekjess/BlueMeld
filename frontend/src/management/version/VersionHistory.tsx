import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import { fmtTime } from "@shared/format";
import type { Version, VersionDetail } from "@shared/types";
import { cx } from "@shared/ui/cx";
import { StateBadge } from "../StateBadge";

/** Every version of the report, this one highlighted; nothing when there is only one. */
export function VersionHistory({ v }: { v: VersionDetail }): ReactElement | null {
  if (v.history.length <= 1) return null;
  return (
    <div className="panel">
      <div className="panel-head">
        <h3>Version history</h3>
      </div>
      <ol className="mg-history">
        {v.history.map((h) => (
          <li key={h.id} className={cx(h.id === v.id && "current")}>
            <HistoryEntry h={h} />
          </li>
        ))}
      </ol>
    </div>
  );
}

function HistoryEntry({ h }: { h: Version }): ReactElement {
  return (
    <Link to={`/v/${h.id}`}>
      <div className="row-wrap">
        <b>v{h.number}</b>
        <StateBadge state={h.state} />
        <span className="muted tiny">{fmtTime(h.created_at)}</span>
      </div>
      {h.change_note && <div className="small">{h.change_note}</div>}
      {h.state === "recalled" && h.recall_reason && (
        <div className="small mg-danger-text">Recalled: {h.recall_reason}</div>
      )}
      {h.accepted_at && <div className="tiny muted">Accepted {fmtTime(h.accepted_at)}</div>}
      {h.returned_at && (
        <div className="tiny muted">
          {h.state === "accepted" ? "More information requested" : "Returned"} {fmtTime(h.returned_at)}
        </div>
      )}
    </Link>
  );
}
