// The event form: a new event, or an edit of one.
import type { ReactElement } from "react";
import { Button } from "@shared/ui/Button";
import { Field } from "@shared/ui/Field";
import { Modal } from "@shared/ui/Modal";
import { EVENT_KIND_LABEL } from "@shared/format";
import { useEvidence } from "../../data";
import { ConfidenceSeg } from "../common/ConfidenceSeg";
import { EVENT_ENDPOINT_TYPES } from "./endpoints";
import type { EventDraft } from "./eventDraft";
import { EventDescriptionFields } from "./EventDescriptionFields";
import { EventObservablesField } from "./EventObservablesField";
import { EventTimeField } from "./EventTimeField";
import { EvidenceField } from "./EvidenceChecklist";
import { PrincipalField } from "./PrincipalField";
import { SystemPicker } from "./SystemPicker";
import { useEventForm } from "./useEventForm";

/** The kinds an analyst can pick: containment events come from executed action requests. */
const KIND_OPTIONS = Object.entries(EVENT_KIND_LABEL).filter(([k]) => k !== "containment");

export interface EventFormProps {
  invId: string;
  wsId: string;
  /** What the form opens with: `{}` for a new event, an existing event's draft, or a suggestion. */
  draft: EventDraft;
  onClose: () => void;
  onSaved: () => void;
  /** Ask the coach to draft the Management description (offered for a saved event). */
  onRewrite?: (eventId: string) => void;
}

/** The event form in a modal: time, kind, source and target systems, principal, confidence,
 * observables, descriptions, and evidence. Ctrl+Enter saves. */
export function EventForm({ invId, wsId, draft, onClose, onSaved, onRewrite }: EventFormProps): ReactElement {
  const evidence = useEvidence(invId);
  const { draft: d, set, unknownTime, setUnknownTime, busy, save } = useEventForm(invId, draft, { onSaved, onClose });
  return (
    <Modal
      title={d.id ? "Edit event" : "New event"}
      onClose={onClose}
      wide
      footer={
        <>
          <span className="muted small grow">
            Source and target are systems: pick one, or type a hostname or IP and the system is found or created.
          </span>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={busy} onClick={save} kbd="Ctrl↵">
            {d.id ? "Save" : "Add event"}
          </Button>
        </>
      }
    >
      <div className="form-grid" onKeyDown={(e) => e.key === "Enter" && (e.ctrlKey || e.metaKey) && void save()}>
        <EventTimeField
          occurredAt={d.occurred_at}
          precision={d.precision}
          unknownTime={unknownTime}
          onChange={set}
          onUnknownTime={setUnknownTime}
        />
        <Field label="What happened">
          <select className="select" value={d.kind} onChange={(e) => set({ kind: e.target.value })}>
            {KIND_OPTIONS.map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Source">
          <SystemPicker
            wsId={wsId}
            value={d.source ?? null}
            onChange={(v) => set({ source: v })}
            placeholder="Where it came from (optional)"
            types={EVENT_ENDPOINT_TYPES}
          />
        </Field>
        <Field label="Target (or the system where it happened)">
          <SystemPicker
            wsId={wsId}
            value={d.target ?? null}
            onChange={(v) => set({ target: v })}
            types={EVENT_ENDPOINT_TYPES}
          />
        </Field>
        <PrincipalField invId={invId} principal={d.principal} onChange={(v) => set({ principal: v })} />
        <Field label="Confidence">
          <ConfidenceSeg value={d.confidence} onChange={(v) => set({ confidence: v })} />
        </Field>
        <EventObservablesField
          invId={invId}
          observables={d.observables ?? []}
          onChange={(v) => set({ observables: v })}
        />
        <EventDescriptionFields
          eventId={d.id}
          analyst={d.description_analyst}
          management={d.description_management}
          onChange={set}
          onRewrite={onRewrite}
        />
        <EvidenceField
          evidence={evidence}
          selected={d.evidence_ids ?? []}
          onChange={(ids) => set({ evidence_ids: ids })}
          fallbackToId
        />
      </div>
    </Modal>
  );
}
