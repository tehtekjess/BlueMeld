// The Events tab's toolbar: new event, suggest events, select all, and Report as TTP.
import type { ReactElement } from "react";
import { CalendarPlus, Crosshair, Sparkles } from "lucide-react";
import { Button } from "@shared/ui/Button";
import type { TimelineEvent } from "@shared/types";
import { canEdit, useBoardCtx } from "../ctx";

export interface EventsToolbarProps {
  list: TimelineEvent[];
  /** The events selected for "Report as TTP". */
  picked: Set<string>;
  onSuggest: () => void;
}

export function EventsToolbar({ list, picked, onSuggest }: EventsToolbarProps): ReactElement {
  const b = useBoardCtx();
  const edit = canEdit(b);
  const selectAll = (all: boolean): void => {
    for (const ev of list) if (picked.has(ev.id) !== all) b.toggleEvent(ev.id);
  };
  return (
    <div className="pane-toolbar">
      {edit && (
        <Button size="sm" icon={<CalendarPlus size={13} />} onClick={() => b.openEvent()} kbd="E">
          Event
        </Button>
      )}
      {edit && (
        <Button
          size="sm"
          variant="ghost"
          icon={<Sparkles size={13} />}
          onClick={onSuggest}
          title="Turn the timestamped lines of an excerpt into events (M on a card)"
        >
          Suggest events
        </Button>
      )}
      <span className="spacer" />
      {edit && list.length > 0 && (
        <label className="check small" title="Select all for a TTP report">
          <input
            type="checkbox"
            checked={list.length > 0 && list.every((e) => picked.has(e.id))}
            onChange={(e) => selectAll(e.target.checked)}
          />
          all
        </label>
      )}
      {edit && b.perms.can_report_ttp && picked.size > 0 && (
        <Button size="sm" variant="primary" icon={<Crosshair size={13} />} onClick={b.reportAsTtp} kbd="⇧T">
          Report {picked.size} as TTP
        </Button>
      )}
    </div>
  );
}
