// The plan by priority (SPEC 2.21): every question in the order it is worked, under High, Medium and Low. What is still
// to be answered comes first; the answered ones are folded at the end of their priority.
import { useEffect, useId, useRef, type ReactElement } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { plural } from "../format";
import { toastError } from "../toast";
import type { PlanLevel, PlanQuestion } from "../types";
import { cx } from "../ui/cx";
import { MoveButtons, type MoveBy } from "../ui/MoveButtons";
import { GroupHead } from "./GroupHead";
import { waitingCounts, waitingWords } from "./hypotheses";
import { PlanColumns } from "./PlanColumns";
import { filtersOn, NO_FILTER } from "./planFilter";
import type { PlanRows } from "./planRows";
import type { Shown } from "./planShown";
import { QuestionRow } from "./QuestionRow";
import { canMove, countsOf, isOpen, LEVELS, levelLabel } from "./questions";
import type { LevelFolds } from "./useLevelFolds";

const LEVEL_HINT: Readonly<Record<PlanLevel, string>> = {
  high: "Worked first, from the top",
  medium: "Next",
  low: "When there is time",
};

/** Why a question doesn't move one place while a filter hides some that are left to answer: it may be past one of
 * them. "Still open" hides none: the answered ones are passed over anyway. */
const BLOCKED = "Clear the filters to move a question one place";

export interface PlanByPriorityProps {
  shown: Shown;
  plan: PlanRows;
  folds: LevelFolds;
}

export function PlanByPriority({ shown, plan, folds }: PlanByPriorityProps): ReactElement {
  const moves = plan.reader.orders;
  return (
    <div className={cx("plan-by-priority", moves && "has-move")}>
      <PlanColumns move={moves} />
      {levelsOf(shown).map((g) => (
        <LevelGroup key={g.level} {...g} plan={plan} folds={folds} />
      ))}
    </div>
  );
}

/** The priorities with their questions that show: all three of them, or, where only some questions show, those that
 * have one. */
function levelsOf({ questions, narrowed }: Shown): Omit<LevelGroupProps, "plan" | "folds">[] {
  const hides = filtersOn(narrowed ?? NO_FILTER).some((name) => name !== "open");
  return LEVELS.map((level) => ({
    level,
    questions: questions.filter((q) => q.level === level),
    narrowed: narrowed !== null,
    hides,
  })).filter((g) => narrowed === null || g.questions.length > 0);
}

interface LevelGroupProps {
  level: PlanLevel;
  /** Those that show, in the order they are worked. */
  questions: readonly PlanQuestion[];
  plan: PlanRows;
  folds: LevelFolds;
  /** They are only some of them. */
  narrowed: boolean;
  /** Some of those that don't show are left to answer, so a move could be past one. */
  hides: boolean;
}

/** The questions at one priority under a heading that folds them away. */
function LevelGroup(props: LevelGroupProps): ReactElement {
  const { level, questions, folds, narrowed } = props;
  const headingId = useId();
  const folded = folds.folded.has(level);
  const waiting = waitingWords(waitingCounts(questions));
  return (
    <section className="plan-group" aria-labelledby={headingId}>
      <GroupHead
        id={headingId}
        name={levelLabel(level)}
        folded={folded}
        onFold={() => folds.toggle(level)}
        summary={LEVEL_HINT[level]}
      >
        <span className="plan-meta">{countsOf(questions, narrowed) || "No questions"}</span>
        {waiting && <span className="badge badge-accent">{waiting}</span>}
      </GroupHead>
      {!folded && <LevelQuestions {...props} titleId={headingId} />}
    </section>
  );
}

/** Those still to be answered, the ones suggested after the ones on the plan, as the server lists them; then those
 * answered. */
function LevelQuestions({ level, questions, plan, folds, hides, titleId }: LevelGroupProps & { titleId: string }) {
  const left = questions.filter(isOpen);
  const answered = questions.filter((q) => !isOpen(q));
  return (
    <>
      {left.length > 0 && (
        <ul className="plan-q-list flat" aria-labelledby={titleId}>
          {left.map((q) => (
            <QuestionRow key={q.id} q={q} plan={plan} placed move={moverOf(q, plan, hides)} />
          ))}
        </ul>
      )}
      {questions.length === 0 && <p className="plan-none plan-pad">Nothing at this priority.</p>}
      {answered.length > 0 && (
        <Answered
          questions={answered}
          plan={plan}
          open={folds.answered.has(level)}
          onToggle={() => folds.toggleAnswered(level)}
        />
      )}
    </>
  );
}

interface AnsweredProps {
  questions: readonly PlanQuestion[];
  plan: PlanRows;
  open: boolean;
  onToggle: () => void;
}

/** The answered questions at a priority, behind one line that counts them, so that what is left stays in view. */
function Answered({ questions, plan, open, onToggle }: AnsweredProps): ReactElement {
  const id = useId();
  return (
    <div className="plan-answered">
      <button type="button" id={id} className="plan-fold plan-answered-fold" aria-expanded={open} onClick={onToggle}>
        {open ? <ChevronDown size={16} aria-hidden /> : <ChevronRight size={16} aria-hidden />}
        {plural(questions.length, "answered question")}
      </button>
      {open && (
        <ul className="plan-q-list flat" aria-labelledby={id}>
          {questions.map((q) => (
            <QuestionRow key={q.id} q={q} plan={plan} placed move={plan.reader.orders ? null : undefined} />
          ))}
        </ul>
      )}
    </div>
  );
}

/** A question's Move up and Move down, given the id of its words: none for a reader who doesn't order the questions;
 * room for them beside one only suggested, which has no place in the order yet. */
function moverOf(
  q: PlanQuestion,
  plan: PlanRows,
  blocked: boolean,
): ((textId: string) => ReactElement) | null | undefined {
  if (!plan.reader.orders) return undefined;
  if (q.state !== "current") return null;
  return (textId) => <Mover q={q} plan={plan} textId={textId} blocked={blocked} />;
}

interface MoverProps {
  q: PlanQuestion;
  plan: PlanRows;
  textId: string;
  /** It can't move one place just now. */
  blocked: boolean;
}

function Mover({ q, plan, textId, blocked }: MoverProps): ReactElement {
  const box = useRef<HTMLDivElement | null>(null);
  const all = plan.list.questions;
  const place = all.indexOf(q);
  useEffect(() => {
    // the row moved under the button that has the focus: keep it in view
    if (box.current?.contains(document.activeElement)) box.current.scrollIntoView({ block: "nearest" });
  }, [place]);
  return (
    <div className="plan-move" ref={box}>
      <MoveButtons
        up={canMove(all, q.id, "up")}
        down={canMove(all, q.id, "down")}
        onMove={(by: MoveBy) => void plan.questionChanges.move(q.id, by < 0 ? "up" : "down").catch(toastError)}
        describedBy={textId}
        blocked={blocked ? BLOCKED : undefined}
      />
    </div>
  );
}
