// The event form's observables: chips (each can change type or be removed) and a picker.
import type { ReactElement } from "react";
import { X } from "lucide-react";
import { Field } from "@shared/ui/Field";
import { TypedChip } from "@shared/observables/TypedChip";
import type { ObservableValue } from "./endpoints";
import { ObservablePicker } from "./ObservablePicker";

type Observable = NonNullable<ObservableValue>;

export interface EventObservablesFieldProps {
  invId: string;
  observables: Observable[];
  onChange: (observables: Observable[]) => void;
}

export function EventObservablesField({ invId, observables, onChange }: EventObservablesFieldProps): ReactElement {
  return (
    <div className="span-2">
      <Field label="Observables in this event" hint="Click an observable to change its type.">
        <div className="row wrap" style={{ gap: 4, marginBottom: 4 }}>
          {observables.map((o, i) => (
            <span key={(o.observable_id || o.value) + String(i)} className="picked">
              <TypedChip o={o} onRetype={(t) => onChange(observables.map((x, j) => (j === i ? t : x)))} />
              <button
                type="button"
                className="icon-x"
                onClick={() => onChange(observables.filter((_, j) => j !== i))}
                aria-label="Remove"
              >
                <X size={12} />
              </button>
            </span>
          ))}
        </div>
        <ObservablePicker invId={invId} onPick={(v) => onChange([...observables, v])} />
      </Field>
    </div>
  );
}
