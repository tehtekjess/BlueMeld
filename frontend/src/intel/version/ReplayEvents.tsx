import type { ReactElement } from "react";
import { Copy } from "lucide-react";
import { useLabels } from "@shared/auth";
import { AutoTextarea } from "@shared/ui/AutoTextarea";
import { Button } from "@shared/ui/Button";
import { cx } from "@shared/ui/cx";
import { Empty } from "@shared/ui/Empty";
import { EventSummary } from "@shared/board/EventSummary";
import type { DraftGap, TimelineEvent, VersionDraft } from "@shared/types";
import { gapKey } from "./checkItems";
import { GapLine } from "./GapLine";

interface ReplayEventsProps {
  d: VersionDraft;
  /** Check items by the event they are about. */
  byTarget: Map<string, DraftGap[]>;
  /** Management descriptions by event id. */
  descs: Record<string, string>;
  onDescs: (descs: Record<string, string>) => void;
  ro: boolean;
  onWaive: (g: DraftGap) => void;
}

/** The events in the replay: the analyst's description beside the one for Management, with the
 * check items on each event. */
export function ReplayEvents({ d, byTarget, descs, onDescs, ro, onWaive }: ReplayEventsProps): ReactElement {
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Events in the replay</h3>
        <span className="muted small">{d.events.length} events</span>
      </div>
      {d.events.length === 0 && (
        <Empty title="The report cites no events">The replay will be a single card without movement.</Empty>
      )}
      <ol className="ve-events">
        {d.events.map((e) => (
          <ReplayEvent
            key={e.id}
            e={e}
            gaps={(byTarget.get(e.id) ?? []).filter((g) => g.open)}
            desc={descs[e.id]}
            onDesc={(text) => onDescs({ ...descs, [e.id]: text })}
            ro={ro}
            onWaive={onWaive}
          />
        ))}
      </ol>
    </section>
  );
}

interface ReplayEventProps {
  e: TimelineEvent;
  gaps: DraftGap[];
  /** The Management description being edited; undefined before the draft loads. */
  desc: string | undefined;
  onDesc: (text: string) => void;
  ro: boolean;
  onWaive: (g: DraftGap) => void;
}

function ReplayEvent({ e, gaps, desc, onDesc, ro, onWaive }: ReplayEventProps): ReactElement {
  const labels = useLabels();
  return (
    <li className={cx("ve-event", gaps.some((g) => !g.waived) && "has-gap")}>
      <div className="ve-event-body">
        <div className="ve-analyst">
          <div className="label">Analyst</div>
          <EventSummary ev={{ ...e, description_management: null }} compact />
        </div>
        <div className="ve-mgmt">
          <div className="row">
            <span className="label">For {labels.management}</span>
            <span className="spacer" />
            {!ro && e.description_analyst && !desc && (
              <Button size="sm" variant="ghost" icon={<Copy size={12} />} onClick={() => onDesc(e.description_analyst)}>
                Start from analyst text
              </Button>
            )}
          </div>
          <AutoTextarea
            value={desc ?? ""}
            minRows={2}
            maxRows={8}
            placeholder="Plain language: what happened, where, and why it matters"
            onChange={(ev) => onDesc(ev.target.value)}
            disabled={ro}
          />
        </div>
      </div>
      {gaps.length > 0 && (
        <div className="ve-gaps">
          {gaps.map((g) => (
            <GapLine key={gapKey(g)} gap={g} canWaive={!ro} onWaive={() => onWaive(g)} />
          ))}
        </div>
      )}
    </li>
  );
}
