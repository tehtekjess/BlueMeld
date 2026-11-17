import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, ArrowRight } from "lucide-react";
import { ago } from "@shared/format";
import { Empty } from "@shared/ui/Empty";
import type { QueryLike } from "@shared/ui/QueryState";
import { QueryView } from "@shared/ui/QueryView";
import type { ActionRequest } from "@shared/types";

/** The Overview's panel of urgent action requests waiting for endorsement, from the `raised` ones. */
export function UrgentRequests({ raised }: { raised: QueryLike<ActionRequest[]> }): ReactElement {
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Urgent action requests</h3>
        <Link to="/actions" className="small">
          All requests <ArrowRight size={12} />
        </Link>
      </div>
      <QueryView query={raised} errorTitle="Could not load the action requests">
        {(rows) => <UrgentList urgent={rows.filter((a) => a.urgency === "urgent")} />}
      </QueryView>
    </section>
  );
}

function UrgentList({ urgent }: { urgent: ActionRequest[] }): ReactElement {
  if (!urgent.length) return <Empty title="No urgent requests waiting" />;
  return (
    <ul className="intel-list">
      {urgent.map((a) => (
        <li key={a.id} className="urgent-row">
          <AlertTriangle size={15} className="urgent-icon" />
          <div className="grow">
            <div>
              <b>{a.action_type?.label}</b> on <span className="mono">{a.target_system?.label || a.target}</span>
            </div>
            <div className="muted small">
              {a.workspace_name} · #{a.investigation?.number} {a.investigation?.title} · raised {ago(a.raised_at)} by{" "}
              {a.raised_by_name}
            </div>
          </div>
          <Link className="btn btn-sm btn-danger" to="/actions">
            Review
          </Link>
        </li>
      ))}
    </ul>
  );
}
