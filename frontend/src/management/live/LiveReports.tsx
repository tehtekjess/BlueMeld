import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, FileText } from "lucide-react";
import { TtpKey } from "@shared/ttp/TtpKey";
import type { ManagementInvestigation } from "@shared/types";
import { cx } from "@shared/ui/cx";
import { LIVE_TTP_STATUS } from "../constants";

type LiveReport = ManagementInvestigation["ttp_reports"][number];

/** The investigation's reports and where each stands; the ones that reached Management link to them. */
export function LiveReports({ reports }: { reports: LiveReport[] }): ReactElement {
  return (
    <div className="panel">
      <div className="panel-head">
        <FileText size={16} className="muted" />
        <h3>Reports from this investigation</h3>
      </div>
      {reports.length === 0 ? (
        <div className="panel-pad muted small">No reports yet.</div>
      ) : (
        <ul className="mg-live-reports">
          {reports.map((r) => (
            <li key={r.key}>
              <ReportRow r={r} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ReportRow({ r }: { r: LiveReport }): ReactElement {
  const st = LIVE_TTP_STATUS[r.status] ?? { label: r.status, cls: "" };
  const body = (
    <>
      <TtpKey k={r.key} />
      <span className="mono small">{r.attack_id || "—"}</span>
      <span className={cx("badge", st.cls)}>{st.label}</span>
      {r.version_id && <ArrowRight size={14} className="faint" />}
    </>
  );
  return r.version_id ? <Link to={`/v/${r.version_id}`}>{body}</Link> : <div>{body}</div>;
}
