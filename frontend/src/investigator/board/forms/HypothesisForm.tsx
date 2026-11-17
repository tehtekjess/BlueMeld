// Record a new hypothesis; the history is kept.
import { useState, type ReactElement } from "react";
import { api } from "@shared/api";
import { AutoTextarea } from "@shared/ui/AutoTextarea";
import { Button } from "@shared/ui/Button";
import { Modal } from "@shared/ui/Modal";
import { useSubmit } from "@shared/ui/useSubmit";

export interface HypothesisFormProps {
  invId: string;
  /** The current hypothesis, shown above the box. */
  current?: string;
  onClose: () => void;
  onSaved: () => void;
}

/** Record a new hypothesis (Ctrl+Enter saves, as Record does: once, and never a blank one); the board
 * keeps the earlier ones. */
export function HypothesisForm({ invId, current, onClose, onSaved }: HypothesisFormProps): ReactElement {
  const [text, setText] = useState("");
  const { submit: save, busy } = useSubmit(
    async () => {
      await api.post(`/investigations/${invId}/hypotheses`, { text });
      onSaved();
      onClose();
    },
    { ready: !!text.trim() },
  );
  return (
    <Modal
      title="Change the hypothesis"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={busy} disabled={!text.trim()} onClick={save}>
            Record hypothesis
          </Button>
        </>
      }
    >
      {current && (
        <div className="callout small">
          <span className="muted">Current:</span> {current}
        </div>
      )}
      <AutoTextarea
        minRows={3}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="What do you now think is happening, and why?"
        autoFocus
        onKeyDown={(e) => e.key === "Enter" && (e.ctrlKey || e.metaKey) && void save()}
      />
      <div className="muted small">The history is kept; the Summary tab shows how the read evolved.</div>
    </Modal>
  );
}
