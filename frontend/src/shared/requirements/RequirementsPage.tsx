import { useState, type ReactElement } from "react";
import { Plus, Target } from "lucide-react";
import { useLabels } from "@shared/auth";
import { toastError } from "@shared/toast";
import type { Requirement } from "@shared/types";
import { Button } from "@shared/ui/Button";
import { Empty } from "@shared/ui/Empty";
import { QueryState } from "@shared/ui/QueryState";
import { AnswerDialog } from "./AnswerDialog";
import { useRequirementChanges, useRequirements, type RequirementChanges } from "./data";
import { RequirementDialog } from "./RequirementDialog";
import { RequirementRow, type RowActions } from "./RequirementRow";
import "./requirements.css";

/** How many requirements may be open or answered at once (SPEC 6.1). */
const MAX_OPEN = 20;

/** The dialog open on the page, if any. */
type Dialog = { kind: "add" } | { kind: "edit"; r: Requirement } | { kind: "answer"; r: Requirement };

interface RequirementsPageProps {
  /** The bundle's key of the requirements list (`ik.requirements`, `mk.requirements`), so its live topic reloads
   * it. */
  listKey: readonly string[];
  /** The Intel cell answers; Management doesn't. */
  canAnswer: boolean;
}

/** What Management needs to know about the incident, in order: Management and the Intel cell add, edit, order,
 * close and reopen requirements, and the Intel cell answers them (SPEC 2.19). */
export function RequirementsPage({ listKey, canAnswer }: RequirementsPageProps): ReactElement {
  const labels = useLabels();
  const q = useRequirements(listKey);
  const changes = useRequirementChanges(listKey);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const rows = q.data ?? [];
  const live = rows.filter((r) => r.status !== "closed");
  const closed = rows.filter((r) => r.status === "closed");
  const full = live.length >= MAX_OPEN;
  return (
    <div className="page req-page">
      <div className="page-head">
        <div className="titles">
          <h1>Requirements</h1>
          <div className="sub">
            What {labels.management || "Management"} needs to know about the incident, most important first. The{" "}
            {(labels.workspaces || "teams").toLowerCase()} see each one and where it stands, never the answers.
          </div>
        </div>
        <Button
          variant="primary"
          icon={<Plus size={15} />}
          onClick={() => setDialog({ kind: "add" })}
          disabled={full}
          title={full ? `Keep to ${MAX_OPEN} requirements: close one first` : undefined}
        >
          Add a requirement
        </Button>
      </div>
      {!q.data ? (
        <QueryState query={q} errorTitle="Could not load the requirements" />
      ) : (
        <RequirementLists
          live={live}
          closed={closed}
          listKey={listKey}
          actionsFor={(r, i) => rowActions(r, i, { live, changes, canAnswer, open: setDialog })}
          onAdd={() => setDialog({ kind: "add" })}
        />
      )}
      <PageDialog dialog={dialog} rows={rows} changes={changes} onClose={() => setDialog(null)} />
    </div>
  );
}

interface RowActionContext {
  live: readonly Requirement[];
  changes: RequirementChanges;
  canAnswer: boolean;
  open: (d: Dialog) => void;
}

/** What a row can do: move within the open list, edit, answer (the Intel cell), close, or open again. */
function rowActions(r: Requirement, i: number, { live, changes, canAnswer, open }: RowActionContext): RowActions {
  const save = (p: Promise<unknown>): void => void p.catch(toastError);
  if (r.status === "closed")
    return { onEdit: () => open({ kind: "edit", r }), onReopen: () => save(changes.setStatus(r.id, "open")) };
  return {
    onMove: (by) => save(changes.move(r.id, by)),
    first: i === 0,
    last: i === live.length - 1,
    onEdit: () => open({ kind: "edit", r }),
    onAnswer: canAnswer ? () => open({ kind: "answer", r }) : undefined,
    onClose: () => save(changes.setStatus(r.id, "closed")),
  };
}

interface RequirementListsProps {
  live: readonly Requirement[];
  closed: readonly Requirement[];
  listKey: readonly string[];
  actionsFor: (r: Requirement, i: number) => RowActions;
  onAdd: () => void;
}

/** The open and answered requirements in order, then the closed ones; with none, how to start. */
function RequirementLists({ live, closed, listKey, actionsFor, onAdd }: RequirementListsProps): ReactElement {
  const labels = useLabels();
  if (!live.length && !closed.length)
    return (
      <Empty
        icon={<Target size={28} />}
        title="No requirements yet"
        action={
          <Button variant="primary" icon={<Plus size={15} />} onClick={onAdd}>
            Add a requirement
          </Button>
        }
      >
        A requirement is one thing {labels.management || "Management"} needs to know to make a decision, such as "Is
        data leaving the network?". Keep the list short, three to seven, and put the most important first.
      </Empty>
    );
  return (
    <>
      <section className="panel">
        <ol className="req-list">
          {live.map((r, i) => (
            <RequirementRow key={r.id} r={r} n={i + 1} listKey={listKey} actions={actionsFor(r, i)} />
          ))}
        </ol>
        {!live.length && <div className="panel-pad muted">Every requirement is closed.</div>}
      </section>
      {closed.length > 0 && (
        <section className="panel">
          <div className="panel-head">
            <h3>Closed</h3>
          </div>
          <ul className="req-list">
            {closed.map((r) => (
              <RequirementRow key={r.id} r={r} listKey={listKey} actions={actionsFor(r, -1)} />
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

interface PageDialogProps {
  dialog: Dialog | null;
  rows: readonly Requirement[];
  changes: RequirementChanges;
  onClose: () => void;
}

/** The open dialog: add or edit a requirement, or answer one. */
function PageDialog({ dialog, rows, changes, onClose }: PageDialogProps): ReactElement | null {
  if (!dialog) return null;
  if (dialog.kind === "answer")
    return (
      <AnswerDialog
        requirement={dialog.r}
        onSave={(text, confidence) => changes.answer(dialog.r.id, text, confidence)}
        onClose={onClose}
      />
    );
  const editing = dialog.kind === "edit" ? dialog.r : undefined;
  return (
    <RequirementDialog
      editing={editing}
      existing={rows}
      onSave={(t) => (editing ? changes.edit(editing.id, t) : changes.add(t))}
      onClose={onClose}
    />
  );
}
