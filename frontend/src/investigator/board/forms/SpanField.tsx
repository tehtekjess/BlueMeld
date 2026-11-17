// The time span a search covered: two times in UTC, either one left open, and a warning when the end comes first.
// Each input's name says all its label does, "in UTC" and "(optional)" included.
import { useId, type ReactElement } from "react";
import { Field } from "@shared/ui/Field";
import { spanBackwards, type SpanInput } from "./span";

export interface SpanFieldProps {
  value: SpanInput;
  onChange: (span: SpanInput) => void;
}

export function SpanField({ value, onChange }: SpanFieldProps): ReactElement {
  const id = useId();
  return (
    <Field
      label="Time span searched, in UTC (optional)"
      htmlFor={`${id}-from`}
      hint="Leave an end empty when the search had none."
    >
      <div className="row" style={{ gap: 6 }}>
        <input
          id={`${id}-from`}
          className="input mono"
          type="datetime-local"
          aria-label="Searched from, in UTC (optional)"
          value={value.from}
          onChange={(e) => onChange({ ...value, from: e.target.value })}
        />
        <span className="muted small">to</span>
        <input
          className="input mono"
          type="datetime-local"
          aria-label="Searched to, in UTC (optional)"
          value={value.to}
          onChange={(e) => onChange({ ...value, to: e.target.value })}
        />
      </div>
      {spanBackwards(value) && (
        <div className="callout callout-danger small" role="alert">
          The time span ends before it starts.
        </div>
      )}
    </Field>
  );
}
