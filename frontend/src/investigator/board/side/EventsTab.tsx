// Events tab: the timeline, with multi-select for "Report as TTP".
import { useMemo, useState, type ReactElement } from "react";
import { CalendarPlus, Sparkles } from "lucide-react";
import { api } from "@shared/api";
import { Button } from "@shared/ui/Button";
import { Confirm } from "@shared/ui/Confirm";
import { Empty } from "@shared/ui/Empty";
import { toast, toastError } from "@shared/toast";
import type { TimelineEvent } from "@shared/types";
import { useEvents, useEvidence, useTTPReport } from "../../data";
import { canEdit, useBoardCtx } from "../ctx";
import { EventRow } from "./EventRow";
import { EventsToolbar } from "./EventsToolbar";
import { queryStatus } from "./queryStatus";

export interface EventsTabProps {
  /** "Suggest events": from the selected card, or by choosing one. */
  onSuggest: () => void;
}

/** No events yet: what they are, where they come from, and, for the team, Make events or Add an event. */
function NoEvents({ onSuggest }: EventsTabProps): ReactElement {
  const b = useBoardCtx();
  const actions = canEdit(b) && (
    <>
      <Button size="sm" variant="primary" icon={<Sparkles size={13} />} onClick={onSuggest}>
        Make events
      </Button>
      <Button size="sm" icon={<CalendarPlus size={13} />} onClick={() => b.openEvent()} kbd="E">
        Add an event
      </Button>
    </>
  );
  return (
    <Empty title="No events yet" term="event" action={actions}>
      They come from timestamps in your cards: Make events turns a card's timestamped lines into events, and the tag
      menu makes one from a selected timestamp. You can also add one yourself.
    </Empty>
  );
}

/** The board's events in time order. Each can be selected for a TTP report, added to the open
 * draft, rewritten by the coach, edited, or deleted. */
export function EventsTab({ onSuggest }: EventsTabProps): ReactElement {
  const b = useBoardCtx();
  const events = useEvents(b.invId);
  const evidence = useEvidence(b.invId);
  const draftQ = useTTPReport(b.ttpId);
  // a report this user may add to: one still with the team, on a board they can edit
  const draft = draftQ.data?.editable && canEdit(b) ? draftQ.data : null;
  const [deleting, setDeleting] = useState<TimelineEvent | null>(null);
  const evIndex = useMemo(() => new Map((evidence.data ?? []).map((e, i) => [e.id, i + 1])), [evidence.data]);
  const evCard = useMemo(() => new Map((evidence.data ?? []).map((e) => [e.id, e.card_id])), [evidence.data]);
  const cited = new Set((draft?.events ?? []).map((e) => e.id));
  const picked = new Set(b.selection.events);
  const list = events.data ?? [];

  const rewrite = async (id: string): Promise<void> => {
    try {
      await api.post(`/investigations/${b.invId}/coach/rewrite`, { target: "event", event_id: id });
      toast("The coach is drafting a management description; it will appear as a card");
    } catch (e) {
      toastError(e);
    }
  };
  const addToDraft = async (id: string): Promise<void> => {
    if (!draft) return;
    try {
      await api.post(`/ttp-reports/${draft.id}/events`, { id });
      toast(`Added to ${draft.key}`);
      await b.changed();
    } catch (e) {
      toastError(e);
    }
  };

  const status = queryStatus(events, {
    errorTitle: "Could not load the events",
    isEmpty: !list.length,
    empty: <NoEvents onSuggest={onSuggest} />,
  });
  return (
    <div className="pane-body">
      <EventsToolbar list={list} picked={picked} onSuggest={onSuggest} />
      {status ?? (
        <ol className="r-timeline">
          {list.map((e) => (
            <EventRow
              key={e.id}
              e={e}
              picked={picked.has(e.id)}
              addTo={draft && !cited.has(e.id) ? draft.key : null}
              evIndex={evIndex}
              evCard={evCard}
              onAddToDraft={addToDraft}
              onRewrite={rewrite}
              onDelete={setDeleting}
            />
          ))}
        </ol>
      )}
      {deleting && (
        <Confirm
          title="Delete this event?"
          danger
          body="It disappears from the timeline, the map, and any draft TTP report that cites it. The card it came from stays."
          confirmLabel="Delete"
          onConfirm={async () => {
            // a refusal (frozen, containment) stays in the dialog
            await api.del(`/events/${deleting.id}`);
            await b.changed();
          }}
          onClose={() => setDeleting(null)}
        />
      )}
    </div>
  );
}
