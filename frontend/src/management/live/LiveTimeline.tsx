import type { ReactElement } from "react";
import { EventSummary } from "@shared/board/EventSummary";
import type { TimelineEvent } from "@shared/types";
import { cx } from "@shared/ui/cx";
import { Empty } from "@shared/ui/Empty";

/** The investigation's timeline in Management's words; working events are marked. */
export function LiveTimeline({ events }: { events: TimelineEvent[] }): ReactElement {
  if (!events.length) return <Empty title="No timeline events yet" />;
  return (
    <ol className="mg-timeline">
      {events.map((e) => (
        <li key={e.id} className={cx("panel", !e.vetted && "working")}>
          <EventSummary ev={e} audience="management" />
        </li>
      ))}
    </ol>
  );
}
