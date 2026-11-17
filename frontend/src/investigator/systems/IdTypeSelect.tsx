// The identifier type menu beside an identifier value (hostname, IP address, domain, MAC).
import type { ReactElement } from "react";
import { ID_TYPES } from "./kinds";

export interface IdTypeSelectProps {
  value: string;
  onChange: (type: string) => void;
}

/** Pick an identifier's type. */
export function IdTypeSelect({ value, onChange }: IdTypeSelectProps): ReactElement {
  return (
    <select
      className="select"
      style={{ width: 130, flex: "0 0 auto" }}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      aria-label="Identifier type"
    >
      {ID_TYPES.map((t) => (
        <option key={t.value} value={t.value}>
          {t.label}
        </option>
      ))}
    </select>
  );
}
