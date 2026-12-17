// The event form's time: when it happened (UTC), how precisely, or that the time is unknown.
import { useId, type ClipboardEvent, type ReactElement } from "react";
import { Field } from "@shared/ui/Field";
import { fromUtcInput, toLocalInput } from "@shared/format";
import { toast } from "@shared/toast";
import { precisionOf } from "../tag/model";
import { parseTimestamp } from "../tag/selection";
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
  /** A browser's date-time input takes no pasted text, so a time copied from a log is read as the tag menu reads one. */
  const paste = (e: ClipboardEvent): void => {
    e.preventDefault();
    const text = e.clipboardData.getData("text");
    const at = parseTimestamp(text);
    if (at) onChange({ occurred_at: at, precision: precisionOf(text) });
    else toast("No time could be read in what you pasted");
  };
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
          onPaste={paste}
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
