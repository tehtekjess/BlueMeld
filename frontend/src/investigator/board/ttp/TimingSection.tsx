// When the TTP occurred (first and last seen, in UTC), how precisely, and with what confidence.
import type { ReactElement } from "react";
import { Field } from "@shared/ui/Field";
import { useLatestChoice, useLatestSaver, type LatestChoice } from "@shared/ui/useLatestSave";
import { fromUtcInput, toLocalInput } from "@shared/format";
import type { TTPReport } from "@shared/types";
import { ConfidenceSeg } from "../common/ConfidenceSeg";
import { useFieldDraft } from "../common/useFieldDraft";
import type { FormCalls } from "./formCalls";

const PRECISIONS = ["second", "minute", "hour", "day", "unknown"] as const;

interface TimeFieldProps {
  field: "first_seen" | "last_seen";
  label: string;
  value: string | null;
  calls: FormCalls;
}

/** A UTC time saved on blur, when it changed; one save at a time, the last one winning. A time saved
 * meanwhile (a refresh) doesn't replace what is being typed. */
function TimeField({ field, label, value, calls }: TimeFieldProps): ReactElement {
  const saver = useLatestSaver((next: string | null) => calls.call(() => calls.patch({ [field]: next })));
  const draft = useFieldDraft(toLocalInput(value));
  return (
    <div id={`ttp-core-${field}`}>
      <Field label={label}>
        <input
          className="input mono"
          type="datetime-local"
          step={1}
          value={draft.text}
          onChange={(e) => draft.setText(e.target.value)}
          onFocus={draft.onFocus}
          onBlur={() => {
            draft.onBlur();
            const next = fromUtcInput(draft.text);
            if (next !== value) void saver.save(next);
          }}
          aria-label={label}
        />
      </Field>
    </div>
  );
}

/** A change saved through the form's calls (which show its errors), one at a time, the last one winning. */
function useReportChoice(value: string, field: "confidence" | "precision", calls: FormCalls): LatestChoice<string> {
  return useLatestChoice(value, (v: string) => calls.call(() => calls.patch({ [field]: v })));
}

/** Which of the section's fields show: all of them (the full form), or one step's: the times and their
 * precision ("time"), or the confidence. */
export type TimingPart = "all" | "time" | "confidence";

export interface TimingSectionProps {
  t: TTPReport;
  calls: FormCalls;
  part?: TimingPart;
}

export function TimingSection({ t, calls, part = "all" }: TimingSectionProps): ReactElement {
  const confidence = useReportChoice(t.confidence, "confidence", calls);
  const precision = useReportChoice(t.precision, "precision", calls);
  const time = part !== "confidence";
  return (
    <section className="tf-sec form-grid">
      {time && <TimeField field="first_seen" label="First seen (UTC)" value={t.first_seen} calls={calls} />}
      {time && <TimeField field="last_seen" label="Last seen (UTC)" value={t.last_seen} calls={calls} />}
      {part !== "time" && (
        <div id="ttp-core-confidence">
          <Field label="Confidence">
            <ConfidenceSeg value={confidence.value} onChange={confidence.choose} />
          </Field>
        </div>
      )}
      {time && (
        <Field label="Time precision">
          <select className="select" value={precision.value} onChange={(e) => precision.choose(e.target.value)}>
            {PRECISIONS.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </Field>
      )}
    </section>
  );
}
