import { useId, useState, type ReactElement } from "react";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, MessageSquareReply, Pencil, RotateCcw, X } from "lucide-react";
import { useLabels } from "@shared/auth";
import { ago, plural } from "@shared/format";
import type { FiledQuestion, Requirement, RequirementAnswer } from "@shared/types";
import { Button } from "@shared/ui/Button";
import { QueryState } from "@shared/ui/QueryState";
import { useRequirement } from "./data";
import { confidenceLabel, noIncidentAnswer, ownAnswers, statusBadge, statusLabel } from "./words";

/** What a row can do; each is missing where the row can't do it. */
export interface RowActions {
  /** Move it among the requirements not closed: up (-1) or down (1). */
  onMove?: (by: -1 | 1) => void;
  /** It is first, or last, of those: that move is offered but disabled. */
  first?: boolean;
  last?: boolean;
  onEdit: () => void;
  /** Answer it (again), for the incident or a team. */
  onAnswer?: () => void;
  onClose?: () => void;
  onReopen?: () => void;
}

interface RequirementRowProps {
  r: Requirement;
  /** Its place in the list, from 1; none for a closed one. */
  n?: number;
  listKey: readonly string[];
  actions: RowActions;
}

/** One requirement: its place, what is asked and why, where it stands, its answer, the questions filed under it,
 * what can be done with it, and (opened) its history. */
export function RequirementRow({ r, n, listKey, actions }: RequirementRowProps): ReactElement {
  const [open, setOpen] = useState(false);
  const textId = useId(); // the row's buttons are described by what it asks
  return (
    <li className="req-row">
      <div className="req-main">
        {n !== undefined && <span className="req-n">{n}</span>}
        <div className="req-body">
          <div className="req-top">
            <span className="req-text" id={textId}>
              {r.text}
            </span>
            <span className={statusBadge(r.status)}>{statusLabel(r)}</span>
          </div>
          {r.why && <div className="small muted">{r.why}</div>}
          <AnswerLine r={r} />
          <button
            type="button"
            className="linklike small req-more"
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
          >
            {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            {r.questions.total
              ? `${plural(r.questions.total, "question")} filed (${r.questions.open} open), and the answers so far`
              : "The answers so far"}
          </button>
        </div>
        <RowButtons actions={actions} answered={!!r.answer} describedBy={textId} />
      </div>
      {open && <RequirementHistory listKey={listKey} id={r.id} />}
    </li>
  );
}

/** The incident's current answer, how sure and when, and which teams have their own; or that none was given yet. */
function AnswerLine({ r }: { r: Requirement }): ReactElement {
  const teamsWord = (useLabels().workspaces || "teams").toLowerCase();
  const { answer } = r;
  if (!answer) return <div className="small muted">{noIncidentAnswer(r.teams_answered, teamsWord)}</div>;
  const own = ownAnswers(r.teams_answered, teamsWord);
  return (
    <div className="req-answer">
      <div>{answer.text}</div>
      <div className="small muted">
        {confidenceLabel(answer.confidence)} · {answer.by.name ?? "?"} · answered {ago(answer.at)}
        {own ? ` · ${own}` : ""}
      </div>
    </div>
  );
}

interface RowButtonsProps {
  actions: RowActions;
  answered: boolean;
  /** The id of the row's text, which describes each button. */
  describedBy: string;
}

/** The row's buttons: move it, edit it, answer it, close it or open it again. A move it can't make stays, disabled
 * but focusable (`aria-disabled`), so the focus stays on it when the row reaches the end of the list. */
function RowButtons({ actions, answered, describedBy }: RowButtonsProps): ReactElement {
  const { onMove } = actions;
  return (
    <div className="req-actions">
      {onMove && (
        <>
          <MoveButton
            label="Move up"
            icon={<ArrowUp size={14} />}
            end={!!actions.first}
            onMove={() => onMove(-1)}
            describedBy={describedBy}
          />
          <MoveButton
            label="Move down"
            icon={<ArrowDown size={14} />}
            end={!!actions.last}
            onMove={() => onMove(1)}
            describedBy={describedBy}
          />
        </>
      )}
      {actions.onAnswer && (
        <Button
          size="sm"
          icon={<MessageSquareReply size={14} />}
          onClick={actions.onAnswer}
          aria-describedby={describedBy}
        >
          {answered ? "Answer again" : "Answer"}
        </Button>
      )}
      <Button
        size="sm"
        variant="ghost"
        icon={<Pencil size={14} />}
        onClick={actions.onEdit}
        aria-describedby={describedBy}
      >
        Edit
      </Button>
      {actions.onClose && (
        <Button
          size="sm"
          variant="ghost"
          icon={<X size={14} />}
          onClick={actions.onClose}
          aria-describedby={describedBy}
        >
          Close
        </Button>
      )}
      {actions.onReopen && (
        <Button
          size="sm"
          variant="ghost"
          icon={<RotateCcw size={14} />}
          onClick={actions.onReopen}
          aria-describedby={describedBy}
        >
          Open again
        </Button>
      )}
    </div>
  );
}

interface MoveButtonProps {
  label: string;
  icon: ReactElement;
  /** The row is already at that end of the list. */
  end: boolean;
  onMove: () => void;
  describedBy: string;
}

/** Move up or Move down, named and titled; at the end of the list it does nothing and says it is disabled. */
function MoveButton({ label, icon, end, onMove, describedBy }: MoveButtonProps): ReactElement {
  return (
    <Button
      size="sm"
      variant="ghost"
      icon={icon}
      aria-label={label}
      title={label}
      aria-disabled={end}
      aria-describedby={describedBy}
      onClick={end ? undefined : onMove}
    />
  );
}

/** Where a filed question stands: open, answered (when), or can't be answered. */
function filedState(f: FiledQuestion): string {
  if (f.status === "open") return "open";
  return f.status === "cant" ? "can't be answered" : `answered ${ago(f.answered_at)}`;
}

/** For each answer (newest first), whether it is the current one for whom it answers: the incident, or its team. */
function currentMarks(answers: readonly RequirementAnswer[]): boolean[] {
  const seen = new Set<string>();
  return answers.map((a) => {
    const key = a.workspace?.id ?? "";
    const first = !seen.has(key);
    seen.add(key);
    return first;
  });
}

/** Every answer, newest first: how sure, who and when, whom it is for once any team has its own, and which are
 * current. */
function AnswerHistory({ answers }: { answers: readonly RequirementAnswer[] }): ReactElement {
  if (!answers.length) return <div className="small muted">None yet.</div>;
  const teamed = answers.some((a) => a.workspace);
  const current = currentMarks(answers);
  return (
    <ol className="req-answers">
      {answers.map((a, i) => (
        <li key={`${a.at ?? ""}-${i}`}>
          <div>{a.text}</div>
          <div className="small muted">
            {confidenceLabel(a.confidence)} · {a.by.name ?? "?"} · {ago(a.at)}
            {teamed ? ` · for ${a.workspace?.name ?? "the incident"}` : ""}
            {current[i] ? " · current" : ""}
          </div>
        </li>
      ))}
    </ol>
  );
}

/** Every answer the requirement was given, newest first, and the questions filed under it. */
function RequirementHistory({ listKey, id }: { listKey: readonly string[]; id: string }): ReactElement {
  const labels = useLabels();
  const q = useRequirement(listKey, id);
  if (!q.data) return <QueryState query={q} errorTitle="Could not load the requirement's history" />;
  const { answers, filed } = q.data;
  return (
    <div className="req-history">
      <h4>Answers</h4>
      <AnswerHistory answers={answers} />
      <h4>Questions filed under it</h4>
      {filed.length ? (
        <ul className="req-filed">
          {filed.map((f) => (
            <li key={f.id}>
              <span>{f.text}</span>{" "}
              <span className="small muted">
                {f.workspace.name ?? labels.workspace} · {filedState(f)}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <div className="small muted">
          None. Questions the {labels.intel_cell || "Intel cell"} or the {(labels.workspaces || "teams").toLowerCase()}{" "}
          ask can be filed under it.
        </div>
      )}
    </div>
  );
}
