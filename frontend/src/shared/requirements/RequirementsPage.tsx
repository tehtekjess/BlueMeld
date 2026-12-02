import { useState, type ReactElement } from "react";
import { Plus, Target } from "lucide-react";
import { useLabels } from "@shared/auth";
import { useTeams } from "@shared/teams";
import { toastError } from "@shared/toast";
import type { Requirement, RequirementAnswer } from "@shared/types";
import { Button } from "@shared/ui/Button";
import { Empty } from "@shared/ui/Empty";
import { QueryState } from "@shared/ui/QueryState";
import { AnswerDialog } from "./AnswerDialog";
import { useRequirement, useRequirementChanges, useRequirements, type RequirementChanges } from "./data";
import { RequirementDialog } from "./RequirementDialog";
import { RequirementRow, type RowActions } from "./RequirementRow";
import { SuggestionsPanel } from "./SuggestionsPanel";
import "./requirements.css";

/** How many requirements may be open or answered at once (SPEC 6.1). */
const MAX_OPEN = 20;

/** The dialog open on the page, if any. */
type Dialog = { kind: "add" } | { kind: "edit"; r: Requirement } | { kind: "answer"; r: Requirement };

interface RequirementsPageProps {
  /** The bundle's key of the requirements list (`ik.requirements`, `mk.requirements`), so its live topic reloads
   * it. */
  listKey: readonly string[];
  /** Management adds requirements and decides the ones suggested; the Intel cell suggests them. */
  adds: boolean;
}

/** What Management needs to know about the incident, in order: Management adds requirements and approves the ones
 * suggested; Management and the Intel cell edit, order, close, reopen and answer them (SPEC 2.19). */
export function RequirementsPage({ listKey, adds }: RequirementsPageProps): ReactElement {
  const labels = useLabels();
  const q = useRequirements(listKey);
  const changes = useRequirementChanges(listKey);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const rows = q.data ?? [];
  const live = rows.filter((r) => r.status !== "closed");
  const closed = rows.filter((r) => r.status === "closed");
  const full = adds && live.length >= MAX_OPEN;
  const management = labels.management || "Management";
  return (
    <div className="page req-page">
      <div className="page-head">
        <div className="titles">
          <h1>Requirements</h1>
          <div className="sub">
            What {management} needs to know about the incident, most important first. {management} adds them and
            approves the ones suggested; each {(labels.workspace || "team").toLowerCase()} sees them on its plan, with
            the answers.
          </div>
        </div>
        <Button
          variant="primary"
          icon={<Plus size={15} />}
          onClick={() => setDialog({ kind: "add" })}
          disabled={full}
          title={full ? `Keep to ${MAX_OPEN} requirements: close one first` : undefined}
        >
          {adds ? "Add a requirement" : "Suggest a requirement"}
        </Button>
      </div>
      <SuggestionsPanel listKey={listKey} adds={adds} changes={changes} />
      {!q.data ? (
        <QueryState query={q} errorTitle="Could not load the requirements" />
      ) : (
        <RequirementLists
          live={live}
          closed={closed}
          listKey={listKey}
          adds={adds}
          actionsFor={(r, i) => rowActions(r, i, { live, changes, open: setDialog })}
          onAdd={() => setDialog({ kind: "add" })}
        />
      )}
      <PageDialog
        dialog={dialog}
        rows={rows}
        listKey={listKey}
        adds={adds}
        changes={changes}
        onClose={() => setDialog(null)}
      />
    </div>
  );
}

interface RowActionContext {
  live: readonly Requirement[];
  changes: RequirementChanges;
  open: (d: Dialog) => void;
}

/** What a row can do: move within the open list, edit, answer, close, or open again. */
function rowActions(r: Requirement, i: number, { live, changes, open }: RowActionContext): RowActions {
  const save = (p: Promise<unknown>): void => void p.catch(toastError);
  if (r.status === "closed")
    return { onEdit: () => open({ kind: "edit", r }), onReopen: () => save(changes.setStatus(r.id, "open")) };
  return {
    onMove: (by) => save(changes.move(r.id, by)),
    first: i === 0,
    last: i === live.length - 1,
    onEdit: () => open({ kind: "edit", r }),
    onAnswer: () => open({ kind: "answer", r }),
    onClose: () => save(changes.setStatus(r.id, "closed")),
  };
}

interface RequirementListsProps {
  live: readonly Requirement[];
  closed: readonly Requirement[];
  listKey: readonly string[];
  adds: boolean;
  actionsFor: (r: Requirement, i: number) => RowActions;
  onAdd: () => void;
}

/** The open and answered requirements in order, then the closed ones; with none, how to start. */
function RequirementLists({ live, closed, listKey, adds, actionsFor, onAdd }: RequirementListsProps): ReactElement {
  const labels = useLabels();
  if (!live.length && !closed.length)
    return (
      <Empty
        icon={<Target size={28} />}
        title="No requirements yet"
        action={
          <Button variant="primary" icon={<Plus size={15} />} onClick={onAdd}>
            {adds ? "Add a requirement" : "Suggest a requirement"}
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
  listKey: readonly string[];
  adds: boolean;
  changes: RequirementChanges;
  onClose: () => void;
}

/** The open dialog: add, suggest or edit a requirement, or answer one. */
function PageDialog({ dialog, rows, listKey, adds, changes, onClose }: PageDialogProps): ReactElement | null {
  if (!dialog) return null;
  if (dialog.kind === "answer")
    return <PageAnswerDialog r={dialog.r} listKey={listKey} changes={changes} onClose={onClose} />;
  const editing = dialog.kind === "edit" ? dialog.r : undefined;
  return (
    <RequirementDialog
      editing={editing}
      suggesting={!editing && !adds}
      existing={rows}
      onSave={(t) => (editing ? changes.edit(editing.id, t) : changes.add(t))}
      onClose={onClose}
    />
  );
}

interface PageAnswerDialogProps {
  r: Requirement;
  listKey: readonly string[];
  changes: RequirementChanges;
  onClose: () => void;
}

/** Answer a requirement for the incident or, when there are several teams, for one of them: each starts from its
 * current answer, read from the requirement's history. */
function PageAnswerDialog({ r, listKey, changes, onClose }: PageAnswerDialogProps): ReactElement {
  const teams = useTeams().data ?? [];
  const history = useRequirement(listKey, r.id).data?.answers ?? [];
  const current = (teamId: string | null): RequirementAnswer | null =>
    teamId ? (history.find((a) => a.workspace?.id === teamId) ?? null) : r.answer;
  return (
    <AnswerDialog
      requirement={r}
      teams={teams.map((t) => ({ id: t.id, name: t.name }))}
      current={current}
      onSave={(a) => changes.answer(r.id, a)}
      onClose={onClose}
    />
  );
}
