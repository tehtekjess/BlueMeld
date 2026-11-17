import type { ReactElement } from "react";
import { useFieldLabelId } from "@shared/ui/Field";
import { Tlp } from "@shared/ui/Tlp";
import { TLP_OPTIONS } from "../constants";

interface TlpSelectProps {
  value: string | null | undefined;
  onChange: (v: string) => void;
  disabled?: boolean;
  /** Offer "Not set" (the default). */
  allowEmpty?: boolean;
}

/** A TLP picker with the marking's pill beside it. Inside a Field, the field's label names it; elsewhere it is
 * named "TLP". */
export function TlpSelect({ value, onChange, disabled, allowEmpty = true }: TlpSelectProps): ReactElement {
  const labelId = useFieldLabelId();
  return (
    <div className="row" style={{ gap: 8 }}>
      <select
        className="select"
        style={{ width: 170 }}
        value={value || ""}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        aria-labelledby={labelId}
        aria-label={labelId ? undefined : "TLP"}
      >
        {allowEmpty && <option value="">Not set</option>}
        {TLP_OPTIONS.map((t) => (
          <option key={t} value={t}>
            TLP:{t}
          </option>
        ))}
      </select>
      <Tlp tlp={value} />
    </div>
  );
}
