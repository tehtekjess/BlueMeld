import type { ReactElement, RefObject } from "react";
import { X } from "lucide-react";
import type { PlanList } from "../types";
import { Button } from "../ui/Button";
import { Seg } from "../ui/Seg";
import { countsLine, waitingCount, type PlanView, type Shown } from "./planShown";
import type { TacticFolds } from "./useTacticFolds";

export interface PlanListHeadProps {
  list: PlanList;
  shown: Shown;
  view: PlanView;
  onView: (v: PlanView) => void;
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

/** The list's heading; how it is arranged; how much of the plan it shows and how much waits (a button that shows that
 * alone); what it is narrowed to (a button that shows all of it again); and a button that folds or opens every
 * tactic. */
export function PlanListHead(props: PlanListHeadProps): ReactElement {
  const { list, shown, view, onView, onWaiting, onAll, titleRef } = props;
  const { narrowed } = shown;
  const waiting = waitingCount(list);
  return (
    <div className="plan-section-head plan-list-head">
      <h2 id={LIST_TITLE_ID} ref={titleRef} tabIndex={-1}>
        Hypotheses and questions
      </h2>
      {(list.questions.length > 0 || view === "priority") && <ViewSwitch view={view} onView={onView} />}
      <span className="plan-meta">{countsLine(list, shown, view)}</span>
      {waiting > 0 && !narrowed && (
        <button
          type="button"
          className="plan-link-button plan-meta-link"
          aria-label={`${waiting} waiting for approval: show only these`}
          onClick={onWaiting}
        >
          {waiting} waiting for approval
        </button>
      )}
      <span className="spacer" />
      {narrowed && (
        <Button size="sm" aria-label={`Only ${narrowed.label}: show the whole plan`} onClick={onAll}>
          Only {narrowed.label}
          <X size={13} aria-hidden />
        </Button>
      )}
      <FoldAll {...props} />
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

/** Folds every tactic, or opens them all; none by priority, or while the list is narrowed. */
function FoldAll({ shown, view, folds }: PlanListHeadProps): ReactElement | null {
  if (shown.narrowed || view !== "tactic" || !folds.several) return null;
  return (
    <Button size="sm" variant="ghost" onClick={folds.toggleAll}>
      {folds.allFolded ? "Open every tactic" : "Fold every tactic"}
    </Button>
  );
}
