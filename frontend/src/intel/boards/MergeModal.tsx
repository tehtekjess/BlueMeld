import { useState, type ReactElement } from "react";
import { toast, toastError } from "@shared/toast";
import { Button } from "@shared/ui/Button";
import { Field, useFieldLabelId } from "@shared/ui/Field";
import { Modal } from "@shared/ui/Modal";
import { QueryState, type QueryLike } from "@shared/ui/QueryState";
import type { Investigation } from "@shared/types";
import { mergeBoard, useWorkspaceBoards } from "./data";

interface MergeModalProps {
  inv: Investigation;
  onClose: () => void;
  /** Called with the surviving board's id after the merge, before the dialog closes. */
  onDone: (into: string) => void;
}

/** Merge a board as a duplicate of another board in the same workspace; nothing is deleted. */
export function MergeModal({ inv, onClose, onDone }: MergeModalProps): ReactElement {
  const [into, setInto] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const boards = useWorkspaceBoards(inv.workspace_id);
  const merge = async () => {
    setBusy(true);
    try {
      await mergeBoard(inv.id, into, note);
      toast("Merged; cards, evidence, and TTP reports moved to the surviving board");
      onDone(into);
      onClose();
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Merge as a duplicate"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="danger" busy={busy} disabled={!into} onClick={merge}>
            Merge into selected
          </Button>
        </>
      }
    >
      <p className="small">
        #{inv.number} is marked a duplicate of the board you pick. Its cards, evidence, events, observables, TTP
        reports, and requests move to the surviving board; nothing is deleted.
      </p>
      <Field label="Surviving board (same workspace)">
        <SurvivorSelect boards={boards} merging={inv.id} value={into} onChange={setInto} />
      </Field>
      <Field label="Note (optional)">
        <input className="input" value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </Modal>
  );
}

interface SurvivorSelectProps {
  /** The workspace's boards. */
  boards: QueryLike<Investigation[]>;
  /** The id of the board being merged, which can't survive itself. */
  merging: string;
  value: string;
  onChange: (boardId: string) => void;
}

/** The workspace's other boards that are not merged; their load error, with Try again, in its place when
 * they fail. Its field's label names it. */
function SurvivorSelect({ boards, merging, value, onChange }: SurvivorSelectProps): ReactElement {
  const labelId = useFieldLabelId();
  if (boards.isError && boards.data === undefined)
    return <QueryState query={boards} errorTitle="Could not load the workspace's boards" />;
  const options = (boards.data ?? []).filter((b) => b.id !== merging && b.raw_status !== "merged");
  return (
    <select className="select" value={value} onChange={(e) => onChange(e.target.value)} aria-labelledby={labelId}>
      <option value="">Choose…</option>
      {options.map((b) => (
        <option key={b.id} value={b.id}>
          #{b.number} {b.title} ({b.status.label})
        </option>
      ))}
    </select>
  );
}
