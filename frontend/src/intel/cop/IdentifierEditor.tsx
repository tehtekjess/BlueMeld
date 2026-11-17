import type { ReactElement } from "react";
import { Plus, Trash2 } from "lucide-react";
import { ALL_TYPES, identifiesSystem, typeLabel } from "@shared/observables/labels";
import { Button } from "@shared/ui/Button";
import { useFieldLabelId } from "@shared/ui/Field";
import type { IdentifierDraft } from "./systemForm";

/** The observable types that can name a system. */
const IDENT_TYPES = ALL_TYPES.filter((t) => identifiesSystem(t.key)).map((t) => t.key);

interface IdentifierEditorProps {
  value: IdentifierDraft[];
  onChange: (idents: IdentifierDraft[]) => void;
}

/** Editable identifier rows (type and value), with Add identifier. Inside a Field, the field's label names the
 * rows as a group. */
export function IdentifierEditor({ value, onChange }: IdentifierEditorProps): ReactElement {
  const labelId = useFieldLabelId();
  const patch = (n: number, change: Partial<IdentifierDraft>) =>
    onChange(value.map((x, j) => (j === n ? { ...x, ...change } : x)));
  return (
    <div className="col" style={{ gap: 6 }} role="group" aria-labelledby={labelId}>
      {value.map((i, n) => (
        <div key={n} className="row">
          <select
            className="select"
            style={{ width: 150 }}
            value={i.type}
            onChange={(e) => patch(n, { type: e.target.value })}
            aria-label="Identifier type"
          >
            {IDENT_TYPES.map((t) => (
              <option key={t} value={t}>
                {typeLabel(t)}
              </option>
            ))}
          </select>
          <input
            className="input mono"
            value={i.value}
            onChange={(e) => patch(n, { value: e.target.value })}
            aria-label="Identifier value"
          />
          <Button
            variant="ghost"
            size="sm"
            icon={<Trash2 size={13} />}
            aria-label="Remove identifier"
            onClick={() => onChange(value.filter((_, j) => j !== n))}
          />
        </div>
      ))}
      <div>
        <Button size="sm" icon={<Plus size={13} />} onClick={() => onChange([...value, { type: "ip", value: "" }])}>
          Add identifier
        </Button>
      </div>
    </div>
  );
}
