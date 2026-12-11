import type { ReactElement, ReactNode } from "react";
import { Button } from "./Button";

export interface ToggleButtonProps {
  on: boolean;
  onChange: (on: boolean) => void;
  children: ReactNode;
}

/** A small button that stays pressed while what it says is on, such as a filter of a list. */
export function ToggleButton({ on, onChange, children }: ToggleButtonProps): ReactElement {
  return (
    <Button size="sm" className="btn-toggle" aria-pressed={on} onClick={() => onChange(!on)}>
      {children}
    </Button>
  );
}
