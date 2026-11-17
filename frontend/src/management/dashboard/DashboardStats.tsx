import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import { CheckCircle2, FolderOpen, Hourglass, ShieldAlert } from "lucide-react";
import { useLabels, useMe } from "@shared/auth";
import type { ManagementDashboard } from "@shared/types";
import { cx } from "@shared/ui/cx";

interface DashboardStatsProps {
  data: ManagementDashboard;
  /** Reports awaiting a decision at the selected TLP levels. */
  awaiting: number;
}

/** The four tiles at the top of the dashboard: awaiting, accepted, open investigations, action requests. */
export function DashboardStats({ data, awaiting }: DashboardStatsProps): ReactElement {
  const labels = useLabels();
  // reading every board live, the open boards tile opens the list of them
  const readsLive = useMe().org.management_view === "live";
  const openBoards = (
    <>
      <div className="row muted">
        <FolderOpen size={16} /> Open {(labels.investigations || "investigations").toLowerCase()}
      </div>
      <div className="n">{data.open_investigations}</div>
      <div className="l">
        across {Object.keys(data.workspaces).length} {(labels.workspaces || "workspaces").toLowerCase()}
      </div>
    </>
  );
  return (
    <div className="grid-stats mg-stats">
      <Link to="/versions" className={cx("panel stat mg-stat", awaiting > 0 && "mg-stat-accent")}>
        <div className="row muted">
          <Hourglass size={16} /> Awaiting your decision
        </div>
        <div className="n">{awaiting}</div>
        <div className="l">{awaiting ? "reports ready to read" : "nothing waiting"}</div>
      </Link>
      <Link to="/versions?state=accepted" className="panel stat mg-stat">
        <div className="row muted">
          <CheckCircle2 size={16} /> Accepted
        </div>
        <div className="n">{data.accepted_count}</div>
        <div className="l">reports accepted so far</div>
      </Link>
      {readsLive ? (
        <Link to="/boards" className="panel stat mg-stat">
          {openBoards}
        </Link>
      ) : (
        <div className="panel stat mg-stat">{openBoards}</div>
      )}
      <Link to="/actions" className={cx("panel stat mg-stat", data.urgent_action_requests > 0 && "mg-stat-urgent")}>
        <div className="row muted">
          <ShieldAlert size={16} /> Action requests
        </div>
        <div className="n">{data.action_requests_awaiting}</div>
        <div className="l">
          {data.urgent_action_requests ? (
            <b className="mg-urgent-text">{data.urgent_action_requests} urgent</b>
          ) : (
            "awaiting approval"
          )}
          {data.urgent_waiting_for_intel > 0 && (
            <div className="mg-urgent-text">
              {data.urgent_waiting_for_intel} urgent with the {labels.intel_cell || "Intel cell"}
            </div>
          )}
        </div>
      </Link>
    </div>
  );
}
