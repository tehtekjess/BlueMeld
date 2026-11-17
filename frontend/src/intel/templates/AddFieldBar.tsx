import type { ReactElement } from "react";
import { Plus } from "lucide-react";
import { Button } from "@shared/ui/Button";
import type { MergedField, RawField } from "./fields";

interface AddFieldBarProps {
  isBase: boolean;
  /** Inherited fields this level does not touch yet. */
  notHere: MergedField[];
  onAdd: (f: RawField) => void;
  onRemoveInherited: (key: string) => void;
}

/** Add a new field, override an inherited one, or drop an inherited one. */
export function AddFieldBar({ isBase, notHere, onAdd, onRemoveInherited }: AddFieldBarProps): ReactElement {
  const offerInherited = !isBase && notHere.length > 0;
  return (
    <div className="row-wrap">
      <Button
        icon={<Plus size={14} />}
        onClick={() => onAdd({ key: "", label: "", kind: "observable", requirement: "recommended", types: [] })}
      >
        New field
      </Button>
      {offerInherited && (
        <InheritedFieldSelect fields={notHere} label="Override an inherited field" onPick={(key) => onAdd({ key })} />
      )}
      {offerInherited && (
        <InheritedFieldSelect fields={notHere} label="Remove an inherited field" onPick={onRemoveInherited} />
      )}
    </div>
  );
}

interface InheritedFieldSelectProps {
  fields: MergedField[];
  /** The prompt, also the accessible name. */
  label: string;
  onPick: (key: string) => void;
}

/** A one-shot menu of inherited fields: picking one acts and the menu goes back to its prompt. */
function InheritedFieldSelect({ fields, label, onPick }: InheritedFieldSelectProps): ReactElement {
  return (
    <select
      className="select"
      style={{ width: 260 }}
      value=""
      onChange={(e) => {
        if (e.target.value) onPick(e.target.value);
      }}
      aria-label={label}
    >
      <option value="">{label}…</option>
      {fields.map((f) => (
        <option key={f.key} value={f.key}>
          {f.label} ({f.key})
        </option>
      ))}
    </select>
  );
}
