import { useId, type ReactElement, type ReactNode } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { cx } from "../ui/cx";
import { useFold } from "./useFold";

export interface PlanBlockProps {
  /** The key its folded state is remembered under. */
  id: string;
  title: string;
  /** One line beside the title, kept when the block is folded. */
  summary?: ReactNode;
  /** Buttons at the right of the heading, while it is open. */
  actions?: ReactNode;
  className?: string;
  children: ReactNode;
}

/** One block at the top of the plan: a heading that folds it to one line (remembered for this person), a summary,
 * its buttons, and its content. */
export function PlanBlock({ id, title, summary, actions, className, children }: PlanBlockProps): ReactElement {
  const [folded, toggle] = useFold(id);
  const bodyId = useId();
  return (
    <section className={cx("panel plan-block", folded && "folded", className)}>
      <div className="plan-block-head">
        <h2 className="plan-block-title">
          <button type="button" className="plan-fold" aria-expanded={!folded} aria-controls={bodyId} onClick={toggle}>
            {folded ? <ChevronRight size={16} aria-hidden /> : <ChevronDown size={16} aria-hidden />}
            {title}
          </button>
        </h2>
        {summary !== undefined && <span className="plan-block-summary">{summary}</span>}
        {!folded && actions && <div className="plan-block-actions">{actions}</div>}
      </div>
      {!folded && (
        <div className="plan-block-body" id={bodyId}>
          {children}
        </div>
      )}
    </section>
  );
}
