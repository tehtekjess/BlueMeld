import { useState, type ReactElement } from "react";
import { ShieldAlert } from "lucide-react";
import { api } from "@shared/api";
import { toast, toastError } from "@shared/toast";
import type { ActionRequest } from "@shared/types";
import { AutoTextarea } from "@shared/ui/AutoTextarea";
import { Button } from "@shared/ui/Button";
import { Modal } from "@shared/ui/Modal";
import { targetName } from "./ArTarget";
import { DecidedNotice } from "./DecidedNotice";

interface DenyDialogProps {
  a: ActionRequest;
  onClose: () => void;
  /** Called after the denial is recorded. */
  onDone: () => void;
}

/** Deny an action request with a reason the team sees. */
export function DenyDialog({ a, onClose, onDone }: DenyDialogProps): ReactElement {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (): Promise<void> => {
    setBusy(true);
    try {
      await api.post(`/action-requests/${a.id}/deny`, { note: note.trim() });
      toast("Denied; the team sees your reason");
      onDone();
      onClose();
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={`Deny: ${a.action_type?.label || "action"} on ${targetName(a)}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="danger" busy={busy} disabled={!note.trim()} onClick={submit}>
            Deny
          </Button>
        </>
      }
    >
      <DecidedNotice a={a} />
      <div className="field">
        <label htmlFor="deny-note">Reason</label>
        <AutoTextarea
          id="deny-note"
          minRows={3}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Why this should not go ahead, or what would change your mind"
        />
      </div>
      <div className="row muted small">
        <ShieldAlert size={14} /> The team keeps investigating; they can raise a new request.
      </div>
    </Modal>
  );
}
