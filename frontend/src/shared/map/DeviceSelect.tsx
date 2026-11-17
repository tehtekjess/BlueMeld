// A select for a system's device type, grouped as the catalog is.
import type { ReactElement } from "react";
import { useFieldLabelId } from "../ui/Field";
import { DEVICE_GROUPS, DEVICE_TYPES, inferDevice, type DeviceSubject } from "./devices";

export interface DeviceSelectProps {
  id?: string;
  /** The device type key; "" or nothing is automatic. */
  value: string | null | undefined;
  /** The system, so the automatic choice can say what the map infers. */
  subject: DeviceSubject;
  onChange: (v: string) => void;
  disabled?: boolean;
}

/** Pick a device type; "" is automatic, and says what the map infers from the rest. Inside a Field, the
 * label names it. */
export function DeviceSelect({ id, value, subject, onChange, disabled }: DeviceSelectProps): ReactElement {
  const auto = inferDevice(subject);
  const labelledBy = useFieldLabelId();
  return (
    <select
      id={id}
      className="select"
      value={value || ""}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
      aria-labelledby={labelledBy}
    >
      <option value="">Automatic: {auto.label}</option>
      {DEVICE_GROUPS.map((g) => (
        <optgroup key={g} label={g}>
          {DEVICE_TYPES.filter((d) => d.group === g).map((d) => (
            <option key={d.key} value={d.key}>
              {d.label}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}
