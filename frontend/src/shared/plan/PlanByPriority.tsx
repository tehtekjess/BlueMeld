// The plan by priority (SPEC 2.21): every question in the order it is worked, under High, Medium and Low.
import { useEffect, useId, useRef, useState, type ReactElement } from "react";
import { toastError } from "../toast";
import type { PlanLevel, PlanQuestion } from "../types";
import { cx } from "../ui/cx";
import { MoveButtons, type MoveBy } from "../ui/MoveButtons";
import { GroupHead } from "./GroupHead";
import { waitingCounts, waitingWords } from "./hypotheses";
import { PlanColumns } from "./PlanColumns";
import type { PlanRows } from "./planRows";
import { QuestionRow } from "./QuestionRow";
import { answeredWords, canMove, LEVELS, levelLabel, questionCounts } from "./questions";

const LEVEL_HINT: Readonly<Record<PlanLevel, string>> = {
  high: "Worked first, from the top",
  medium: "Next",
  low: "When there is time",
};

export interface PlanByPriorityProps {
  /** The questions that show, in the order they are worked. */
  questions: readonly PlanQuestion[];
  plan: PlanRows;
  /** The questions can be moved: the reader orders them, and all of them show. */
  moves: boolean;
}

export function PlanByPriority({ questions, plan, moves }: PlanByPriorityProps): ReactElement {
  return (
    <div className={cx("plan-by-priority", moves && "has-move")}>
      <PlanColumns move={moves} />
      {LEVELS.map((level) => (
        <LevelGroup
          key={level}
          level={level}
          questions={questions.filter((q) => q.level === level)}
          plan={plan}
          moves={moves}
        />
      ))}
    </div>
  );
}

type LevelGroupProps = PlanByPriorityProps & { level: PlanLevel };

/** The questions at one priority under a heading that folds them away; those suggested come after the ones on the
 * plan, as the server lists them. */
function LevelGroup({ level, questions, plan, moves }: LevelGroupProps): ReactElement {
  const headingId = useId();
  const [folded, setFolded] = useState(false);
  const waiting = waitingWords(waitingCounts(questions));
  return (
    <section className="plan-group" aria-labelledby={headingId}>
      <GroupHead
        id={headingId}
        name={levelLabel(level)}
        folded={folded}
        onFold={() => setFolded(!folded)}
        summary={LEVEL_HINT[level]}
      >
        <span className="plan-meta">{answeredWords(questionCounts(questions)) || "No questions"}</span>
        {waiting && <span className="badge badge-accent">{waiting}</span>}
      </GroupHead>
      {!folded && <LevelQuestions level={level} questions={questions} plan={plan} moves={moves} titleId={headingId} />}
    </section>
  );
}

function LevelQuestions({ questions, plan, moves, titleId }: LevelGroupProps & { titleId: string }): ReactElement {
  if (questions.length === 0) return <p className="plan-none plan-pad">Nothing at this priority.</p>;
  return (
    <ul className="plan-q-list flat" aria-labelledby={titleId}>
      {questions.map((q) => (
        <QuestionRow
          key={q.id}
          q={q}
          plan={plan}
          placed
          move={moves ? (textId) => <Mover q={q} plan={plan} textId={textId} /> : undefined}
        />
      ))}
    </ul>
  );
}

/** A question's Move up and Move down; none for one only suggested, which has no place in the order yet. */
function Mover({ q, plan, textId }: { q: PlanQuestion; plan: PlanRows; textId: string }): ReactElement | null {
  const box = useRef<HTMLDivElement | null>(null);
  const all = plan.list.questions;
  const place = all.indexOf(q);
  useEffect(() => {
    // the row moved under the button that has the focus: keep it in view
    if (box.current?.contains(document.activeElement)) box.current.scrollIntoView({ block: "nearest" });
  }, [place]);
  if (q.state !== "current") return null;
  return (
    <div className="plan-move" ref={box}>
      <MoveButtons
        up={canMove(all, q.id, -1)}
        down={canMove(all, q.id, 1)}
        onMove={(by: MoveBy) => void plan.questionChanges.move(q.id, by).catch(toastError)}
        describedBy={textId}
      />
    </div>
  );
}
