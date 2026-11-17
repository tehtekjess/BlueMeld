// Ask Gold: a platform question to the tool specialists.
import { useState, type ReactElement } from "react";
import { api } from "@shared/api";
import { useLabels } from "@shared/auth";
import { AutoTextarea } from "@shared/ui/AutoTextarea";
import { Button } from "@shared/ui/Button";
import { Field } from "@shared/ui/Field";
import { Modal } from "@shared/ui/Modal";
import { toast, toastError } from "@shared/toast";
import { PLATFORMS } from "../constants";

export interface AskGoldProps {
  invId: string;
  /** The card the question is about, if any. */
  cardId?: string | null;
  onClose: () => void;
  onSaved: () => void;
}

/** Ask Gold (the tool specialists) a platform question; they answer in the stream. */
export function AskGold({ invId, cardId, onClose, onSaved }: AskGoldProps): ReactElement {
  const labels = useLabels();
  const [platform, setPlatform] = useState("CrowdStrike");
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      title={`Ask ${labels.gold || "Gold"}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            busy={busy}
            disabled={!question.trim()}
            onClick={async () => {
              setBusy(true);
              try {
                await api.post(`/investigations/${invId}/assistance-requests`, {
                  platform,
                  question,
                  card_id: cardId || undefined,
                });
                toast(`Question sent to ${labels.gold || "Gold"}`);
                onSaved();
                onClose();
              } catch (e) {
                toastError(e);
              } finally {
                setBusy(false);
              }
            }}
          >
            Send
          </Button>
        </>
      }
    >
      <Field label="Platform">
        <select className="select" value={platform} onChange={(e) => setPlatform(e.target.value)}>
          {PLATFORMS.map((p) => (
            <option key={p}>{p}</option>
          ))}
        </select>
      </Field>
      <Field label="Question" hint="Tool specialists answer in this thread.">
        <AutoTextarea minRows={3} value={question} onChange={(e) => setQuestion(e.target.value)} autoFocus />
      </Field>
    </Modal>
  );
}
