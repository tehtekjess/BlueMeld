// The event form's draft and its save.
import { useState } from "react";
import { api } from "@shared/api";
import { useSubmit } from "@shared/ui/useSubmit";
import { eventBody, type EventDraft } from "./eventDraft";

export interface EventFormState {
  draft: EventDraft;
  set: (p: Partial<EventDraft>) => void;
  unknownTime: boolean;
  setUnknownTime: (unknown: boolean) => void;
  busy: boolean;
  /** Create or update the event; on success `onSaved` then `onClose`, on failure a toast. Does
   * nothing while a save is in flight (Add event and Ctrl+Enter share it). */
  save: () => Promise<void>;
}

/** The draft being edited (defaults under what the form was opened with), whether its time is
 * unknown (an existing event without a time), and the save. */
export function useEventForm(
  invId: string,
  initial: EventDraft,
  { onSaved, onClose }: { onSaved: () => void; onClose: () => void },
): EventFormState {
  const [draft, setDraft] = useState<EventDraft>(() => ({
    precision: "second",
    kind: "other",
    confidence: "medium",
    evidence_ids: [],
    observables: [],
    ...initial,
  }));
  const [unknownTime, setUnknownTime] = useState(!!initial.id && !initial.occurred_at);
  const set = (p: Partial<EventDraft>): void => setDraft((x) => ({ ...x, ...p }));

  const { submit: save, busy } = useSubmit(async () => {
    const body = eventBody(draft, { unknownTime });
    if (draft.id) await api.patch(`/events/${draft.id}`, body);
    else await api.post(`/investigations/${invId}/events`, { ...body, card_id: draft.card_id || undefined });
    onSaved();
    onClose();
  });
  return { draft, set, unknownTime, setUnknownTime, busy, save };
}
