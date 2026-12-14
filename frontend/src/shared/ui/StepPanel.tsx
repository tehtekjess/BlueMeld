import { useEffect, useId, useRef, type ReactElement, type ReactNode } from "react";
import { cx } from "./cx";

export interface StepPanelProps {
  /** Which step this is, e.g. 3; with `of`, "Step 3 of 11" above the title. */
  n: number;
  of: number;
  title: string;
  /** What the step decides, in a sentence or two of plain language. */
  intro?: ReactNode;
  children: ReactNode;
  /** The step's buttons (`StepButtons`). */
  footer: ReactNode;
  className?: string;
}

/**
 * One step of a guided task: its number, its title, what it decides, its fields, and its buttons. When the step
 * changes, the focus moves to its title, so a keyboard or screen-reader user starts at the top of the new step.
 */
export function StepPanel({ n, of, title, intro, children, footer, className }: StepPanelProps): ReactElement {
  const id = useId();
  const heading = useRef<HTMLHeadingElement | null>(null);
  const shown = useRef(n);
  useEffect(() => {
    if (shown.current === n) return; // not on the first step shown: its first field may take the focus
    shown.current = n;
    heading.current?.focus();
  }, [n]);
  return (
    <section className={cx("step-panel", className)} aria-labelledby={id}>
      <header className="step-panel-head">
        <div className="step-count">
          Step {n} of {of}
        </div>
        <h2 id={id} ref={heading} tabIndex={-1}>
          {title}
        </h2>
        {intro && <div className="step-intro">{intro}</div>}
      </header>
      <div className="step-panel-body">{children}</div>
      <footer className="step-panel-foot">{footer}</footer>
    </section>
  );
}
