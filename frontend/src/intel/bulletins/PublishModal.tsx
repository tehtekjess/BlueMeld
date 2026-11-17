import { useState, type ReactElement } from "react";
import { useLabels } from "@shared/auth";
import { toastError } from "@shared/toast";
import { Button } from "@shared/ui/Button";
import { Modal } from "@shared/ui/Modal";

interface PublishModalProps {
  /** The draft has unsaved changes, which are saved first. */
  dirty: boolean;
  onClose: () => void;
  /** Publish now (null) or at the given ISO time; a rejection is shown and keeps the dialog open. */
  onPublish: (when: string | null) => Promise<void>;
}

/** Publish a bulletin now or schedule it. */
export function PublishModal({ dirty, onClose, onPublish }: PublishModalProps): ReactElement {
  const labels = useLabels();
  const [mode, setMode] = useState<"now" | "later">("now");
  const [when, setWhen] = useState("");
  const [busy, setBusy] = useState(false);
  const publish = async () => {
    setBusy(true);
    try {
      await onPublish(mode === "later" ? new Date(when).toISOString() : null);
      onClose();
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={`Publish the ${(labels.bulletin || "bulletin").toLowerCase()}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={busy} disabled={mode === "later" && !when} onClick={publish}>
            {mode === "now" ? "Publish now" : "Schedule"}
          </Button>
        </>
      }
    >
      {dirty && <div className="callout callout-info small">Your changes are saved first.</div>}
      <label className="check">
        <input type="radio" checked={mode === "now"} onChange={() => setMode("now")} /> Release now
      </label>
      <label className="check">
        <input type="radio" checked={mode === "later"} onChange={() => setMode("later")} /> Schedule for
      </label>
      {mode === "later" && (
        <input className="input" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
      )}
      <p className="muted small">
        Published {(labels.bulletins || "bulletins").toLowerCase()} are immutable; compose a new one to correct it.
      </p>
    </Modal>
  );
}
