import type { ReactElement, ReactNode } from "react";
import { useLabels } from "../auth";
import { ago } from "../format";
import type { Question } from "../types";
import { Button } from "../ui/Button";
import { cx } from "../ui/cx";
import { AnswerForm } from "./AnswerForm";
import { QuestionAnswer } from "./QuestionAnswer";
import { QUESTION_STATUS, questionFor } from "./questionText";
import { useQuestionActions, type QuestionActions, type QuestionChanged } from "./useQuestionActions";
import "./questions.css";

export interface QuestionCardProps {
  q: Question;
  teamName: string;
  onAnchor?: (q: Question) => void;
  /** Gets the updated question, or null once it is removed; a returned promise (the list reloading) keeps
   * the action's button busy until it settles. */
  onChanged: QuestionChanged;
  highlight?: boolean;
  evidence?: { id: string; caption: string }[];
  /** What the answer form shows about the evidence while it loads or after it failed (a `QueryState`). */
  evidenceStatus?: ReactNode;
  canRemove?: boolean;
  /** A past view (the mind map "as of" a date): no Answer, Remove or Reopen. */
  readOnly?: boolean;
  /** The requirement it is filed under, numbered ("2. Is the actor still active?"). */
  requirement?: string;
}

/** One question: what it is about, who asked, who it is for, and its answer or an answer form.
 * `evidence` offers evidence from the question's board to attach to an answer. */
export function QuestionCard({
  q,
  teamName,
  onAnchor,
  onChanged,
  highlight,
  evidence,
  evidenceStatus,
  canRemove,
  readOnly,
  requirement,
}: QuestionCardProps): ReactElement {
  const labels = useLabels();
  const cell = labels.intel_cell || "Intel cell";
  const actions = useQuestionActions(q, onChanged);
  const cellName = (c: string | null | undefined): string => (c === "intel" ? cell : teamName);
  return (
    <div className={cx("qcard", highlight && "hl")}>
      <QuestionTop q={q} onAnchor={onAnchor} />
      <div className="qcard-text">{q.text}</div>
      {requirement && <div className="tiny muted">For the requirement {requirement}</div>}
      <QuestionMeta q={q} teamName={teamName} cell={cell} cellName={cellName} />
      {q.status !== "open" && <QuestionAnswer q={q} cellName={cellName} />}
      {!readOnly && (
        <QuestionButtons
          q={q}
          actions={actions}
          evidence={evidence}
          evidenceStatus={evidenceStatus}
          canRemove={canRemove}
        />
      )}
    </div>
  );
}

function QuestionTop({ q, onAnchor }: { q: Question; onAnchor?: (q: Question) => void }): ReactElement {
  return (
    <div className="row-wrap qcard-top">
      <span className={cx("badge", QUESTION_STATUS[q.status].cls)}>{QUESTION_STATUS[q.status].label}</span>
      {onAnchor ? (
        <button type="button" className="qcard-anchor" onClick={() => onAnchor(q)} title="Show it on the chart">
          {q.anchor.label}
        </button>
      ) : (
        <span className="qcard-anchor static">{q.anchor.label}</span>
      )}
      <span className="grow" />
      <span className="tiny muted">{ago(q.created_at)}</span>
    </div>
  );
}

function QuestionMeta({
  q,
  teamName,
  cell,
  cellName,
}: {
  q: Question;
  teamName: string;
  cell: string;
  cellName: (c: string | null | undefined) => string;
}): ReactElement {
  return (
    <div className="tiny muted qcard-meta">
      <span className={cx("qcell", q.asked_by.cell === "intel" && "intel")}>{cellName(q.asked_by.cell)}</span>{" "}
      <b>{q.asked_by.name}</b> asked · for{" "}
      {q.for.kind === "user" ? (
        <b>{q.for.name}</b>
      ) : (
        <span className={cx("qcell", q.for.kind === "intel" && "intel")}>{questionFor(q, teamName, cell)}</span>
      )}
      {q.source.key && (
        <>
          {" "}
          · from the <span className="mono">{q.source.key}</span> review
        </>
      )}
    </div>
  );
}

/** Answer and Remove on an open question (or the answer form), Reopen on an answered one. */
function QuestionButtons({
  q,
  actions,
  evidence,
  evidenceStatus,
  canRemove,
}: {
  q: Question;
  actions: QuestionActions;
  evidence?: { id: string; caption: string }[];
  evidenceStatus?: ReactNode;
  canRemove?: boolean;
}): ReactElement {
  const { running } = actions;
  if (q.status !== "open")
    return (
      <div className="row" style={{ gap: 6 }}>
        <Button
          size="sm"
          variant="ghost"
          busy={running === "reopen"}
          disabled={running !== null}
          onClick={() => void actions.reopen()}
        >
          Reopen
        </Button>
      </div>
    );
  if (actions.answering) return <AnswerForm actions={actions} evidence={evidence} evidenceStatus={evidenceStatus} />;
  return (
    <div className="row" style={{ gap: 6 }}>
      <Button size="sm" disabled={running !== null} onClick={() => actions.setAnswering(true)}>
        Answer
      </Button>
      {canRemove && (
        <Button
          size="sm"
          variant="ghost"
          busy={running === "remove"}
          disabled={running !== null}
          onClick={() => void actions.remove()}
        >
          Remove
        </Button>
      )}
    </div>
  );
}
