// The investigations that name a system, with their event counts.
import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import { Empty } from "@shared/ui/Empty";
import { ago, plural } from "@shared/format";
import type { SystemHub } from "@shared/types";

export interface SystemInvestigationsProps {
  wsId: string;
  investigations: SystemHub["investigations"];
}

/** The investigations that name this system: links to their boards, with status and events. */
export function SystemInvestigations({ wsId, investigations }: SystemInvestigationsProps): ReactElement {
  if (!investigations.length) return <Empty title="No investigation names this system yet" />;
  return (
    <ul className="sys-list">
      {investigations.map((i) => (
        <li key={i.id}>
          <Link to={`/w/${wsId}/i/${i.id}`} className="grow">
            <span className="mono muted">#{i.number}</span> {i.title}
          </Link>
          <span className="small muted nowrap">
            {i.status && i.status !== "open" && <span className="badge badge-outline">{i.status}</span>}{" "}
            {plural(i.events || 0, "event")}
            {i.last_event_at && <> · {ago(i.last_event_at)}</>}
          </span>
        </li>
      ))}
    </ul>
  );
}
