import type { ReactElement, ReactNode } from "react";
import { cx } from "./cx";
import { useFieldLabelId } from "./Field";

/** A segmented control: one of a few options, as a row of buttons. Inside a Field, the label names it; elsewhere,
 * the element `labelledBy` names. */
export function Seg<T extends string>({
  value,
  options,
  onChange,
  labelledBy,
}: {
  value: T;
  options: { value: T; label: ReactNode; icon?: ReactNode }[];
  onChange: (v: T) => void;
  labelledBy?: string;
}): ReactElement {
  const fieldLabel = useFieldLabelId();
  return (
    <div className="seg" role="tablist" aria-labelledby={labelledBy ?? fieldLabel}>
      {options.map((o) => (
        <button
          key={o.value}
          className={cx(o.value === value && "active")}
          onClick={() => onChange(o.value)}
          role="tab"
          aria-selected={o.value === value}
        >
          {o.icon}
          {o.label}
        </button>
      ))}
    </div>
  );
}
