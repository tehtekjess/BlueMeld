import type { ReactElement } from "react";
import { cx } from "../ui/cx";

export interface PlanColumnsProps {
  /** The column before the questions': the hypotheses they are about. */
  first?: string;
  /** The rows have Move up and Move down. */
  move?: boolean;
}

/** The names of the columns, over a list of questions on a wide screen. Each row's cells say the same in words of
 * their own, so these are for sighted readers alone. */
export function PlanColumns({ first, move }: PlanColumnsProps): ReactElement {
  return (
    <div className={cx("plan-cols", first !== undefined && "with-first")} aria-hidden>
      {first !== undefined && <span className="plan-cols-first">{first}</span>}
      <div className="plan-q">
        {move && <span className="plan-q-move">Move</span>}
        <span className="plan-q-main">
          <span className={cx(first !== undefined && "plan-cols-wide")}>Question</span>
          {first !== undefined && <span className="plan-cols-narrow">{first} and question</span>}
        </span>
        <span className="plan-q-pri">Priority</span>
        <span className="plan-q-status">Status</span>
        <span className="plan-q-owner">Owner</span>
        <span className="plan-q-updated">Updated</span>
      </div>
    </div>
  );
}
