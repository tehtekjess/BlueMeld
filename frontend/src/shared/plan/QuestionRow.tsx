// One question on a team's plan (SPEC 2.21): its words, its priority, status, owner and when it last changed, in
// columns that line up down the list; then its answer, the investigations that work it, and what waits for approval on
// it.
import { useId, type ReactElement, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ago, fmtTime, plural } from "../format";
import type { PlanQuestion } from "../types";
import { cx } from "../ui/cx";
import { PriorityTag, StatusBadge } from "./badges";
import { byWhen, type DecisionWords } from "./bits";
import { ClampedText } from "./ClampedText";
import { OwnerName } from "./OwnerName";
import { useQuestionLink } from "./planPlace";
import { placeOf, type Place, type PlanRows } from "./planRows";
import { QuestionMenu } from "./QuestionMenu";
import { isOpen, standingOf, type Reader } from "./questions";
import { SuggestedQuestionChange } from "./SuggestedQuestionChange";
import { Suggestion } from "./Suggestion";
import { WorkedIn } from "./WorkedIn";

/** What the toasts say of a suggested question; those of a suggested change are `bits`'s own. */
const QUESTION_WORDS: DecisionWords = {
  approved: "Question approved: it is on the plan",
  declined: "Question declined",
  withdrawn: "Your question withdrawn",
};

export interface QuestionRowProps {
  q: PlanQuestion;
  plan: PlanRows;
  /** Say what it sits under, where the list around it doesn't. */
  placed?: boolean;
  /** Its Move up and Move down, given the id of its words; null for a row that has none in a list whose rows do. */
  move?: ((textId: string) => ReactNode) | null;
}

/** How the row looks: what marks it for the reader. */
function lookOf(q: PlanQuestion, { reader, found }: PlanRows): string {
  return cx(
    "plan-q",
    q.state === "suggested" && "suggested",
    q.status === "answered" && "answered",
    isOpen(q) && q.owner?.id === reader.id && "mine",
    found === q.id && "fresh",
  );
}

export function QuestionRow({ q, plan, placed, move }: QuestionRowProps): ReactElement {
  const textId = useId();
  const place = placed ? placeOf(q, plan) : null;
  return (
    <li className={lookOf(q, plan)} data-keeps-focus={q.id}>
      {place && <Crumb place={place} />}
      {move !== undefined && <div className="plan-q-move">{move?.(textId)}</div>}
      <div className="plan-q-main">
        <Words q={q} plan={plan} textId={textId} />
        {q.rows > 0 && <Progress q={q} />}
      </div>
      <Cells q={q} reader={plan.reader} />
      <div className="plan-q-actions">
        <QuestionMenu q={q} plan={plan} textId={textId} />
      </div>
      <Notes q={q} plan={plan} textId={textId} />
    </li>
  );
}

/** Its words: the way to its investigation plan, once it is on the plan. */
function Words({ q, plan, textId }: { q: PlanQuestion; plan: PlanRows; textId: string }): ReactElement {
  const link = useQuestionLink(plan.source, q.id);
  if (q.state === "suggested")
    return (
      <div id={textId} className="plan-q-text" tabIndex={-1}>
        {q.text}
      </div>
    );
  return (
    <Link id={textId} className="plan-q-text plan-q-link" data-takes-focus {...link}>
      {q.text}
    </Link>
  );
}

/** How far its investigation plan has come. */
function Progress({ q }: { q: PlanQuestion }): ReactElement {
  return (
    <div className="plan-meta">
      {q.rows_answered} of {plural(q.rows, "technical question")} answered
    </div>
  );
}

/** What it sits under, on one line over the row; the whole of it is its tooltip. */
function Crumb({ place }: { place: Place }): ReactElement {
  return (
    <div className="plan-crumb" title={`${place.head}: ${place.text}`}>
      {place.closed ? <span className="badge">{place.head}</span> : `${place.head} ›`} {place.text}
    </div>
  );
}

/** Its columns. Each says what it is for someone who can't see the heading over it. */
function Cells({ q, reader }: { q: PlanQuestion; reader: Reader }): ReactElement {
  return (
    <>
      <div className="plan-q-pri">
        <span className="sr-only">Priority: </span>
        <PriorityTag level={q.level} />
      </div>
      <div className="plan-q-status">
        {q.state === "current" && (
          <>
            <span className="sr-only">Status: </span>
            <StatusBadge status={standingOf(q)} />
          </>
        )}
      </div>
      <div className={cx("plan-q-owner", !q.owner && "muted")}>
        <span className="sr-only">Owner: </span>
        <OwnerName owner={q.owner} readerId={reader.id} />
      </div>
      <div className="plan-q-updated" title={fmtTime(q.updated_at)}>
        <span className="sr-only">Updated: </span>
        {ago(q.updated_at)}
      </div>
    </>
  );
}

interface NotesProps {
  q: PlanQuestion;
  plan: PlanRows;
  textId: string;
}

/** Whether anything is said of it under its words. */
function hasNotes(q: PlanQuestion): boolean {
  return !!(q.answer ?? q.reopened ?? q.change) || q.state === "suggested" || q.investigations.length > 0;
}

/** Under its words, across the row: why it was reopened, its answer (the earlier one, while it is reopened), the
 * investigations that work it, and what waits for approval. */
function Notes({ q, plan, textId }: NotesProps): ReactElement | null {
  if (!hasNotes(q)) return null;
  return (
    <div className="plan-q-notes">
      {q.reopened && (
        <Note label="Not actually answered" said={{ ...q.reopened, text: q.reopened.why }} textId={textId} />
      )}
      {q.answer && <Note label={q.reopened ? "Earlier answer" : "Answer"} said={q.answer} textId={textId} />}
      <WorkedIn investigations={q.investigations} boardPath={plan.boardPath} textId={textId} />
      <WhatWaits q={q} plan={plan} textId={textId} />
    </div>
  );
}

interface NoteProps {
  label: string;
  said: NonNullable<PlanQuestion["answer"]>;
  textId: string;
}

/** What someone said of it, cut to three lines with Show more. */
function Note({ label, said, textId }: NoteProps): ReactElement {
  return (
    <ClampedText text={said.text} className="plan-q-note" describedBy={textId}>
      <span className="plan-q-label">{label}:</span> {said.text}{" "}
      <span className="plan-meta">{byWhen(said.by, said.at)}</span>
    </ClampedText>
  );
}

/** What waits for approval: the question itself, or a change to it. */
function WhatWaits({ q, plan, textId }: NotesProps): ReactElement | null {
  const shared = { decides: plan.reader.decides, changes: plan.questionChanges, textId };
  if (q.state === "suggested") return <Suggestion item={q} said={QUESTION_WORDS} {...shared} />;
  if (!q.change) return null;
  return (
    <div className="plan-suggestion">
      <Suggestion item={q.change} {...shared} />
      <SuggestedQuestionChange q={q} change={q.change} plan={plan} />
    </div>
  );
}
