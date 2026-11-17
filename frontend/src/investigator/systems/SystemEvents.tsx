// Every event on a system and its aliases, oldest first, marked vetted or in progress.
import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import { ShieldCheck } from "lucide-react";
import { useLabels } from "@shared/auth";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import { queryFailed } from "@shared/ui/QueryState";
import { EventSummary } from "@shared/board/EventSummary";
import type { TimelineEvent } from "@shared/types";
import { useSystemEvents } from "../data";
import { useSystemPanel } from "./context";

export interface SystemEventsProps {
  wsId: string;
  /** The system whose events to list. */
  id: string;
}

/** The events that name this system, each with its investigation and whether a released report cites it. */
export function SystemEvents({ wsId, id }: SystemEventsProps): ReactElement {
  const q = useSystemEvents(id);
  if (q.isLoading) return <Loading />;
  if (queryFailed(q))
    return <LoadError error={q.error} onRetry={() => q.refetch()} title="Could not load the events" />;
  if (!q.data?.events.length) return <Empty title="No events on this system yet" />;
  return (
    <ol className="node-events">
      {q.data.events.map((e) => (
        <SystemEvent key={e.id} wsId={wsId} systemId={id} e={e} />
      ))}
    </ol>
  );
}

function SystemEvent({ wsId, systemId, e }: { wsId: string; systemId: string; e: TimelineEvent }): ReactElement {
  const panel = useSystemPanel();
  const labels = useLabels();
  return (
    <li className={e.in_progress ? "in-progress" : ""}>
      <div className="row small" style={{ gap: 6 }}>
        {e.investigation && (
          <Link to={`/w/${wsId}/i/${e.investigation.id}`} className="grow ellipsis">
            #{e.investigation.number} {e.investigation.title}
          </Link>
        )}
        {e.vetted ? (
          <span className="badge badge-ok" title={`Cited by a report ${labels.management || "Management"} has`}>
            <ShieldCheck size={10} /> vetted
          </span>
        ) : (
          <span className="badge badge-warn" title={`Not yet in a report ${labels.management || "Management"} has`}>
            in progress
          </span>
        )}
      </div>
      <EventSummary ev={{ ...e, vetted: undefined }} compact onSystem={(sid) => sid !== systemId && panel.open(sid)} />
    </li>
  );
}
