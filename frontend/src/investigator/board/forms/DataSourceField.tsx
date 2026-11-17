// The data source a check searched: free text, such as proxy logs or EDR telemetry.
import type { ReactElement } from "react";
import { Field } from "@shared/ui/Field";

export interface DataSourceFieldProps {
  value: string;
  onChange: (dataSource: string) => void;
}

export function DataSourceField({ value, onChange }: DataSourceFieldProps): ReactElement {
  return (
    <Field label="Data source (optional)" hint="Proxy logs, EDR telemetry, mail gateway, …">
      <input className="input" value={value} onChange={(e) => onChange(e.target.value)} />
    </Field>
  );
}
