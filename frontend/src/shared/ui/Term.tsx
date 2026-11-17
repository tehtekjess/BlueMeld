import type { ReactElement, ReactNode } from "react";
import type { TermId } from "../glossary";
import { useTermTip } from "./useTermTip";

export interface TermProps {
  /** The glossary entry it explains. */
  id: TermId;
  /** The words shown; the entry's own term (in the organization's labels) when left out. */
  children?: ReactNode;
  /** The accessible name, when the children aren't words (a meter). */
  label?: string;
}

/**
 * A word the glossary explains, in running text: underlined with dots, its meaning shows a moment after the mouse
 * rests on it, at once on keyboard focus, and on a tap (a second tap hides it). Escape, blur, a press elsewhere
 * and the mouse leaving close it. It is a button, so it takes the focus and has a name; inside a control that
 * already does something (a tab, a menu row), use `useTermTip` on the control instead.
 */
export function Term({ id, children, label }: TermProps): ReactElement {
  const tip = useTermTip(id);
  return (
    <>
      <button type="button" className="term" aria-label={label} {...tip.trigger} onClick={tip.onClick}>
        {children ?? tip.entry?.term}
      </button>
      {tip.tooltip}
    </>
  );
}
