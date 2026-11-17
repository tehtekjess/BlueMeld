import type { ReactElement, ReactNode } from "react";

interface ToggleProps {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: ReactNode;
  hint?: ReactNode;
  disabled?: boolean;
}

/** A labelled checkbox row for a settings form, with an optional hint under the label. */
export function Toggle({ checked, onChange, label, hint, disabled }: ToggleProps): ReactElement {
  return (
    <label className="toggle-row">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <span className="t-label">{label}</span>
        {hint && <div className="t-hint">{hint}</div>}
      </span>
    </label>
  );
}
