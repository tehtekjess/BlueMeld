// The plan by tactic (SPEC 2.21): the hypotheses under each tactic, with their questions beside them, then the questions
// asked straight under a requirement.
import { useId, type ReactElement } from "react";
import type { PlanQuestion } from "../types";
import { GroupHead } from "./GroupHead";
import { waitingCounts, waitingWords } from "./hypotheses";
import { PlanColumns } from "./PlanColumns";
import type { PlanRows } from "./planRows";
import type { Shown } from "./planShown";
import { QuestionRow } from "./QuestionRow";
import { answeredWords, questionCounts } from "./questions";
import { TacticSection } from "./TacticSection";
import { UNDER_REQUIREMENTS, type TacticFolds } from "./useTacticFolds";

export interface PlanByTacticProps {
  shown: Shown;
  plan: PlanRows;
  folds: TacticFolds;
  /** Only what waits for approval shows. */
  onlyWaiting: boolean;
}

/** The groups, each folding to its heading; while the list is narrowed, all of them are open. */
export function PlanByTactic({ shown, plan, folds, onlyWaiting }: PlanByTacticProps): ReactElement {
  const fold = (id: string): { folded: boolean; onFold?: () => void } =>
    shown.narrowed ? { folded: false } : { folded: folds.folded.has(id), onFold: () => folds.toggle(id) };
  const open = shown.narrowed !== null || !folds.allFolded;
  return (
    <>
      {open && <PlanColumns first="Hypothesis" />}
      {shown.groups.map((g) => (
        <TacticSection key={g.id} g={g} under={shown.under} plan={plan} onlyWaiting={onlyWaiting} {...fold(g.id)} />
      ))}
      {shown.loose.length > 0 && (
        <UnderRequirements questions={shown.loose} plan={plan} {...fold(UNDER_REQUIREMENTS)} />
      )}
    </>
  );
}

interface UnderRequirementsProps {
  questions: readonly PlanQuestion[];
  plan: PlanRows;
  folded: boolean;
  onFold?: () => void;
}

/** The questions asked straight under a requirement, each with the requirement it would help answer. */
function UnderRequirements({ questions, plan, folded, onFold }: UnderRequirementsProps): ReactElement {
  const headingId = useId();
  const counts = answeredWords(questionCounts(questions));
  const waiting = waitingWords(waitingCounts(questions));
  return (
    <section className="plan-group" aria-labelledby={headingId}>
      <GroupHead
        id={headingId}
        name="Asked under a requirement"
        folded={folded}
        onFold={onFold}
        summary={folded ? counts : "Questions with no hypothesis"}
      >
        {!folded && <span className="plan-meta">{counts}</span>}
        {waiting && <span className="badge badge-accent">{waiting}</span>}
      </GroupHead>
      {!folded && (
        <ul className="plan-q-list flat" aria-labelledby={headingId}>
          {questions.map((q) => (
            <QuestionRow key={q.id} q={q} plan={plan} placed />
          ))}
        </ul>
      )}
    </section>
  );
}
