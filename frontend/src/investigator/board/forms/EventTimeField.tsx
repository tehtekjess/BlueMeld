// The event form's time: when it happened (UTC), how precisely, or that the time is unknown.
import { useId, type ReactElement } from "react";
import { Field } from "@shared/ui/Field";
import { fromUtcInput, toLocalInput } from "@shared/format";
import type { EventDraft } from "./eventDraft";

const PRECISIONS = ["second", "minute", "hour", "day"];

export interface EventTimeFieldProps {
  occurredAt: string | null | undefined;
  precision: string | undefined;
  unknownTime: boolean;
  onChange: (p: Pick<EventDraft, "occurred_at"> | Pick<EventDraft, "precision">) => void;
  onUnknownTime: (unknown: boolean) => void;
}

export function EventTimeField({
  occurredAt,
  precision,
  unknownTime,
  onChange,
  onUnknownTime,
}: EventTimeFieldProps): ReactElement {
  const id = useId();
  return (
    <Field label="When (UTC)" htmlFor={id}>
      <div className="row" style={{ gap: 6 }}>
        <input
          id={id}
          className="input mono"
          type="datetime-local"
          step={1}
          disabled={unknownTime}
          value={toLocalInput(occurredAt)}
          onChange={(e) => onChange({ occurred_at: fromUtcInput(e.target.value) })}
        />
        <select
          className="select"
          style={{ width: 110 }}
          disabled={unknownTime}
          value={precision}
          onChange={(e) => onChange({ precision: e.target.value })}
          aria-label="Precision"
        >
          {PRECISIONS.map((p) => (
            <option key={p}>{p}</option>
          ))}
        </select>
      </div>
      <label className="check small">
        <input type="checkbox" checked={unknownTime} onChange={(e) => onUnknownTime(e.target.checked)} /> Time unknown
      </label>
    </Field>
  );
}
