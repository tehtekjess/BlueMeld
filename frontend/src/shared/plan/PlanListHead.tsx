import type { ReactElement, RefObject } from "react";
import { X } from "lucide-react";
import { Button } from "../ui/Button";
import { Seg } from "../ui/Seg";
import { waitingCount, type PlanFilter } from "./planFilter";
import { PlanDownload } from "./PlanDownload";
import { PlanFilters } from "./PlanFilters";
import type { PlanRows } from "./planRows";
import { countsLine, type PlanView, type Shown } from "./planShown";
import type { TacticFolds } from "./useTacticFolds";

export interface PlanListHeadProps {
  plan: PlanRows;
  shown: Shown;
  view: PlanView;
  onView: (v: PlanView) => void;
  filter: PlanFilter;
  onFilter: (to: Partial<PlanFilter>) => void;
  folds: TacticFolds;
  /** Show only what waits for approval. */
  onWaiting: () => void;
  /** Show everything again. */
  onAll: () => void;
  titleRef: RefObject<HTMLHeadingElement | null>;
}

/** The id of the list's heading, which names it. */
export const LIST_TITLE_ID = "plan-list-title";
const VIEW_LABEL_ID = "plan-view-label";

/** The list's heading; how it is arranged, and what it can be narrowed to; how much of the plan it shows, with a button
 * that shows all of it again; how much waits (a button that shows that alone); and at the right, a button that folds or
 * opens every tactic, and the plan's Download menu. */
export function PlanListHead(props: PlanListHeadProps): ReactElement {
  const { plan, shown, view, onView, filter, onFilter, onAll, titleRef } = props;
  const { list } = plan;
  const asks = list.questions.length > 0 || view === "priority" || shown.narrowed !== null;
  return (
    <div className="plan-section-head plan-list-head">
      <h2 id={LIST_TITLE_ID} ref={titleRef} tabIndex={-1}>
        Hypotheses and questions
      </h2>
      {asks && (
        <>
          <ViewSwitch view={view} onView={onView} />
          <PlanFilters plan={plan} filter={filter} onFilter={onFilter} />
        </>
      )}
      <span className="plan-meta">{countsLine(list, shown, view)}</span>
      {shown.narrowed && (
        <Button size="sm" variant="ghost" icon={<X size={13} />} onClick={onAll}>
          Clear
        </Button>
      )}
      <WaitingLink {...props} />
      <span className="plan-list-tools">
        <FoldAll {...props} />
        <PlanDownload wsId={plan.source.team.id} />
      </span>
    </div>
  );
}

/** By tactic, or By priority. */
function ViewSwitch({ view, onView }: Pick<PlanListHeadProps, "view" | "onView">): ReactElement {
  return (
    <>
      <span id={VIEW_LABEL_ID} className="sr-only">
        Arrange the plan
      </span>
      <Seg<PlanView>
        value={view}
        onChange={onView}
        labelledBy={VIEW_LABEL_ID}
        options={[
          { value: "tactic", label: "By tactic" },
          { value: "priority", label: "By priority" },
        ]}
      />
    </>
  );
}

/** How much waits for approval: a button that shows that alone. None while the list is narrowed. */
function WaitingLink({ plan, shown, onWaiting }: PlanListHeadProps): ReactElement | null {
  const waiting = waitingCount(plan.list);
  if (waiting === 0 || shown.narrowed) return null;
  return (
    <button
      type="button"
      className="plan-link-button plan-meta-link"
      aria-label={`${waiting} waiting for approval: show only these`}
      onClick={onWaiting}
    >
      {waiting} waiting for approval
    </button>
  );
}

/** Folds every tactic, or opens them all; none by priority, or while the list is narrowed. */
function FoldAll({ shown, view, folds }: PlanListHeadProps): ReactElement | null {
  if (shown.narrowed || view !== "tactic" || !folds.several) return null;
  return (
    <Button size="sm" variant="ghost" onClick={folds.toggleAll}>
      {folds.allFolded ? "Open every tactic" : "Fold every tactic"}
    </Button>
  );
}
