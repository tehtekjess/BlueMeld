import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import { ago } from "@shared/format";
import { Empty } from "@shared/ui/Empty";
import type { QueryLike } from "@shared/ui/QueryState";
import { QueryView } from "@shared/ui/QueryView";
import { SystemPill } from "@shared/board/SystemPill";
import type { ActionRequest } from "@shared/types";
import { arStatusClass } from "../common/status";
import { OPEN_ACTION_STATUSES } from "../constants";

/** The board's action requests, or why they are not shown: Loading, a load error with Try again, or none. */
export function ActionsTab({ actions }: { actions: QueryLike<ActionRequest[]> }): ReactElement {
  return (
    <QueryView
      query={actions}
      errorTitle="Could not load the action requests"
      empty={<Empty title="No action requests from this board" />}
    >
      {(rows) => <ActionRows rows={rows} />}
    </QueryView>
  );
}

/** The action requests; urgent open ones are marked, raised ones link to the Actions page. */
function ActionRows({ rows }: { rows: ActionRequest[] }): ReactElement {
  return (
    <ul className="gap-list">
      {rows.map((a) => (
        <li key={a.id} className={a.urgency === "urgent" && OPEN_ACTION_STATUSES.includes(a.status) ? "blocking" : ""}>
          <div className="row-wrap">
            <span className={`badge ${arStatusClass(a.status)}`}>{a.status}</span>
            {a.urgency === "urgent" && <span className="badge badge-danger">urgent</span>}
            <b>{a.action_type?.label}</b> on{" "}
            {a.target_system ? <SystemPill s={a.target_system} /> : <span className="mono">{a.target}</span>}
          </div>
          <div className="muted small">
            raised {ago(a.raised_at)} by {a.raised_by_name} · routed to {a.executor_group}
          </div>
          {a.status === "raised" && (
            <Link to="/actions" className="small">
              Endorse or return →
            </Link>
          )}
        </li>
      ))}
    </ul>
  );
}
