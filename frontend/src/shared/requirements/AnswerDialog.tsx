import { useState, type ReactElement } from "react";
import { toast, toastError } from "@shared/toast";
import type { Requirement } from "@shared/types";
import { AutoTextarea } from "@shared/ui/AutoTextarea";
import { Button } from "@shared/ui/Button";
import { Field } from "@shared/ui/Field";
import { Modal } from "@shared/ui/Modal";
import { Seg } from "@shared/ui/Seg";
import { CONFIDENCES, confidenceLabel } from "./words";

type Confidence = (typeof CONFIDENCES)[number];

interface AnswerDialogProps {
  requirement: Requirement;
  onSave: (text: string, confidence: Confidence) => Promise<unknown>;
  onClose: () => void;
}

/** The Intel cell answers a requirement, starting from the current answer; the answer it replaces is kept. */
export function AnswerDialog({ requirement: r, onSave, onClose }: AnswerDialogProps): ReactElement {
  const [text, setText] = useState(r.answer?.text ?? "");
  const was = CONFIDENCES.find((c) => c === r.answer?.confidence);
  const [confidence, setConfidence] = useState<Confidence>(was ?? "medium");
  const [busy, setBusy] = useState(false);
  const save = async (): Promise<void> => {
    setBusy(true);
    try {
      await onSave(text.trim(), confidence);
      toast("Answer saved");
      onClose();
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={r.answer ? "Answer again" : "Answer the requirement"}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={busy} disabled={!text.trim()} onClick={save}>
            Save the answer
          </Button>
        </>
      }
    >
      <p className="req-asked">{r.text}</p>
      {r.why && <p className="small muted">{r.why}</p>}
      <Field
        label="Answer"
        hint={r.answer ? "The answer it replaces stays in the requirement's history." : undefined}
        htmlFor="req-answer"
      >
        <AutoTextarea
          id="req-answer"
          minRows={3}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="What we know, in a sentence or two"
        />
      </Field>
      <Field label="How sure are you?">
        <Seg<Confidence>
          value={confidence}
          onChange={setConfidence}
          options={CONFIDENCES.map((c) => ({ value: c, label: confidenceLabel(c) }))}
        />
      </Field>
    </Modal>
  );
}
