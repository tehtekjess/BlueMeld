import type { ReactElement, ReactNode } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";

export interface GroupHeadProps {
  /** The id of the heading, which names the group. */
  id: string;
  name: string;
  /** Whether the group is folded to this heading. */
  folded?: boolean;
  /** Fold it, or open it; none for a group that stays open. */
  onFold?: () => void;
  /** A line beside the name. */
  summary?: string;
  /** What else it says or offers, at the right. */
  children?: ReactNode;
}

/** The heading of one group of the plan's lists: its name, which folds the group away, and a line about it. */
export function GroupHead({ id, name, folded = false, onFold, summary, children }: GroupHeadProps): ReactElement {
  return (
    <div className="plan-group-head">
      <h3 id={id} className="plan-group-title">
        {onFold ? (
          <button type="button" className="plan-fold" aria-expanded={!folded} onClick={onFold}>
            {folded ? <ChevronRight size={16} aria-hidden /> : <ChevronDown size={16} aria-hidden />}
            {name}
          </button>
        ) : (
          name
        )}
      </h3>
      <span className="plan-meta plan-group-summary">{summary}</span>
      {children}
    </div>
  );
}
