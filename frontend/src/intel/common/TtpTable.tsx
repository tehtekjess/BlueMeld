import type { ReactElement, ReactNode } from "react";
import { Link } from "react-router-dom";
import { ago, fmtTime } from "@shared/format";
import { Tlp } from "@shared/ui/Tlp";
import { ActorBadge } from "@shared/ttp/ActorBadge";
import { TechniqueLabel } from "@shared/ttp/TechniqueLabel";
import { TtpKey } from "@shared/ttp/TtpKey";
import { TtpStatusPill } from "@shared/ttp/TtpStatusPill";
import type { IntelTTPRow } from "@shared/types";

interface TtpTableProps {
  rows: IntelTTPRow[];
  showWorkspace?: boolean;
  showActor?: boolean;
  /** Shown instead of the table when there are no rows. */
  empty?: ReactNode;
}

/** TTP report rows (GET /intel/queue, /intel/ttp-reports). */
export function TtpTable({ rows, showWorkspace = true, showActor = true, empty }: TtpTableProps): ReactElement {
  if (!rows.length) return <>{empty}</>;
  return (
    <div className="table-wrap">
      <table className="table ttp-table">
        <thead>
          <tr>
            <th>Report</th>
            <th>Technique</th>
            <th>Status</th>
            {showActor && <th>Actor</th>}
            {showWorkspace && <th>Workspace</th>}
            <th>Flags</th>
            <th>Submitted</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td style={{ minWidth: 220 }}>
                <ReportLinks r={r} />
              </td>
              <td style={{ minWidth: 180 }}>
                <TechniqueLabel t={r.technique} attackId={r.attack_id} />
              </td>
              <td className="nowrap">
                <TtpStatusPill status={r.status_label} />
                {r.stage?.kind === "external" && <div className="muted tiny">{r.stage.label}</div>}
                {r.current_version_number ? <div className="muted tiny">latest v{r.current_version_number}</div> : null}
              </td>
              {showActor && (
                <td className="nowrap">
                  <ActorBadge actor={r.threat_actor} confidence={r.attribution_confidence} size="sm" />
                </td>
              )}
              {showWorkspace && <td className="nowrap">{r.workspace_name}</td>}
              <td>
                <Flags r={r} />
              </td>
              <td className="nowrap small" title={fmtTime(r.submitted_at)}>
                {r.submitted_at ? ago(r.submitted_at) : "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ReportLinks({ r }: { r: IntelTTPRow }): ReactElement {
  return (
    <>
      <Link to={`/t/${r.id}`} className="board-link row" style={{ gap: 6 }}>
        <TtpKey k={r.key} />{" "}
        <span className="ellipsis" style={{ maxWidth: 320 }}>
          {r.title}
        </span>
      </Link>
      {r.investigation && (
        <div className="muted tiny ellipsis" style={{ maxWidth: 380 }}>
          from{" "}
          <Link to={`/b/${r.investigation.id}`}>
            #{r.investigation.number} {r.investigation.title}
          </Link>
        </div>
      )}
    </>
  );
}

function Flags({ r }: { r: IntelTTPRow }): ReactElement {
  return (
    <div className="row-wrap">
      {r.held && <span className="badge badge-warn">held</span>}
      {!!r.waived_gaps && (
        <span className="badge badge-outline" title="Gaps the team waived at submit">
          {r.waived_gaps} waived
        </span>
      )}
      <Tlp tlp={r.tlp} />
    </div>
  );
}
