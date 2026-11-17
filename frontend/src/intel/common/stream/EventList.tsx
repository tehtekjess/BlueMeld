import type { ReactElement } from "react";
import { fmtTime } from "@shared/format";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { queryFailed } from "@shared/ui/QueryState";
import { Loading } from "@shared/ui/Loading";
import { EventSummary } from "@shared/board/EventSummary";
import type { TimelineEvent } from "@shared/types";
import { useBoardEvents } from "./data";

interface EventListProps {
  invId: string;
  onlyIds?: Set<string>;
  /** Events to show instead of the board's (a TTP report's cited events). */
  events?: TimelineEvent[];
}

/** A board's events, or the given `events` (a TTP report's cited events) without loading the board's. */
export function EventList({ invId, onlyIds, events: given }: EventListProps): ReactElement {
  const events = useBoardEvents(given ? undefined : invId);
  if (!given && queryFailed(events))
    return <LoadError error={events.error} onRetry={() => events.refetch()} title="Could not load the events" />;
  if (events.isLoading) return <Loading />;
  const rows = (given ?? events.data ?? []).filter((e) => !onlyIds || onlyIds.has(e.id));
  if (!rows.length) return <Empty title="No events" />;
  return (
    <ol className="intel-events">
      {rows.map((e) => (
        <li key={e.id}>
          <EventSummary ev={e} />
          <div className="muted tiny">
            {e.confidence} confidence · {e.created_by_name || "system"} {fmtTime(e.created_at)}
          </div>
        </li>
      ))}
    </ol>
  );
}
