import { useState, type ReactElement } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, errorText } from "@shared/api";
import { useLabels } from "@shared/auth";
import { typeLabel } from "@shared/observables/labels";
import { toast } from "@shared/toast";
import { AutoTextarea } from "@shared/ui/AutoTextarea";
import { Button } from "@shared/ui/Button";
import { cx } from "@shared/ui/cx";
import { Field } from "@shared/ui/Field";
import { Modal } from "@shared/ui/Modal";
import type { Overlap } from "@shared/types";
import { ik } from "../keys";

type OverlapBoard = Overlap["workspaces"][number]["investigations"][number] & { ws: string };

const boards = (n: number) => `board${n === 1 ? "" : "s"}`;

interface NoteModalProps {
  o: Overlap;
  onClose: () => void;
}

/** Pass an overlap on: post one Intel note to the chosen boards. A retry after a partial failure
 * posts only to the boards that failed. */
export function NoteModal({ o, onClose }: NoteModalProps): ReactElement {
  const labels = useLabels();
  const qc = useQueryClient();
  const invs: OverlapBoard[] = o.workspaces.flatMap((w) => w.investigations.map((i) => ({ ...i, ws: w.name })));
  const [sel, setSel] = useState<string[]>(invs.map((i) => i.id));
  const [text, setText] = useState(
    `${labels.intel_cell}: ${o.value} (${typeLabel(o.type).toLowerCase()}) has also been seen elsewhere in the organization${o.ioc ? " and is tracked as an IOC" : ""}. Treat activity involving it as possibly linked, and tell us what you find.`,
  );
  const [busy, setBusy] = useState(false);
  // Boards the note already reached, and why the others failed: a retry posts only to the failures.
  const [posted, setPosted] = useState<string[]>([]);
  const [failed, setFailed] = useState<Record<string, string>>({});
  const mentionsTeam = o.workspaces.some((w) => text.toLowerCase().includes(w.name.toLowerCase()));
  const title = (id: string) => {
    const i = invs.find((x) => x.id === id);
    return i ? `#${i.number} ${i.title}` : id;
  };
  const post = async () => {
    setBusy(true);
    const ok: string[] = [];
    const bad: Record<string, string> = {};
    for (const id of sel.filter((x) => !posted.includes(x))) {
      try {
        await api.post(`/intel/investigations/${id}/cards`, { body: text.trim() });
        ok.push(id);
      } catch (e) {
        bad[id] = errorText(e);
      }
    }
    setBusy(false);
    setPosted((p) => [...p, ...ok]);
    setFailed(bad);
    setSel(Object.keys(bad)); // deselect the boards that have the note, so a retry cannot post it twice
    void qc.invalidateQueries({ queryKey: ik.boards });
    const n = posted.length + ok.length;
    if (Object.keys(bad).length) {
      toast(`Posted to ${n} ${boards(n)}; failed on ${Object.keys(bad).map(title).join(", ")}`, { error: true });
      return;
    }
    toast(`Note posted to ${n} ${boards(n)}`);
    onClose();
  };
  const failedCount = Object.keys(failed).length;
  return (
    <Modal
      wide
      title={`Pass on ${o.value}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={busy} disabled={!sel.length || !text.trim()} onClick={post}>
            Post to {sel.length} {boards(sel.length)}
          </Button>
        </>
      }
    >
      <Field label="Note" hint="Posted as an Intel card on each selected board. Each team sees only its own board.">
        <AutoTextarea value={text} onChange={(e) => setText(e.target.value)} minRows={3} autoFocus />
      </Field>
      {mentionsTeam && (
        <div className="callout callout-warn small">
          The note names a team. Teams never see each other's work; remove the name unless that is intended.
        </div>
      )}
      {failedCount > 0 && (
        <div className="callout callout-danger small" role="alert">
          Not posted to {failedCount} {boards(failedCount)}; they stay selected so you can try again. Boards marked
          "posted" already have the note.
        </div>
      )}
      <div className="pick-list">
        {invs.map((i) => (
          <PickRow
            key={i.id}
            board={i}
            selected={sel.includes(i.id)}
            posted={posted.includes(i.id)}
            failure={failed[i.id]}
            onToggle={(on) => setSel(on ? [...sel, i.id] : sel.filter((x) => x !== i.id))}
          />
        ))}
      </div>
    </Modal>
  );
}

interface PickRowProps {
  board: OverlapBoard;
  selected: boolean;
  posted: boolean;
  /** Why the last post to this board failed. */
  failure: string | undefined;
  onToggle: (on: boolean) => void;
}

function PickRow({ board, selected, posted, failure, onToggle }: PickRowProps): ReactElement {
  return (
    <label className={cx("pick-row", selected && "on")}>
      <input type="checkbox" checked={selected} disabled={posted} onChange={(e) => onToggle(e.target.checked)} />
      <div className="grow">
        <div>
          #{board.number} {board.title} {posted && <span className="badge badge-ok">posted</span>}
        </div>
        <div className="muted small">{board.ws}</div>
        {failure && (
          <div className="small" style={{ color: "var(--danger)" }}>
            Failed: {failure}
          </div>
        )}
      </div>
    </label>
  );
}
