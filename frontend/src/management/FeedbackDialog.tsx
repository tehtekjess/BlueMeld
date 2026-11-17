import { useState, type ReactElement, type ReactNode } from "react";
import { AutoTextarea } from "@shared/ui/AutoTextarea";
import { Button } from "@shared/ui/Button";
import { Field } from "@shared/ui/Field";
import { Modal } from "@shared/ui/Modal";
import { QuestionsEditor } from "./QuestionsEditor";

interface FeedbackDialogProps {
  title: string;
  intro: ReactNode;
  confirmLabel: string;
  /** Sends the trimmed feedback and the non-empty questions; it toasts its own errors and rethrows. */
  onSubmit: (feedback: string, questions: string[]) => Promise<void>;
  onClose: () => void;
}

/** Feedback + questions dialog used for "Return" and "Request more information". */
export function FeedbackDialog({ title, intro, confirmLabel, onSubmit, onClose }: FeedbackDialogProps): ReactElement {
  const [feedback, setFeedback] = useState("");
  const [questions, setQuestions] = useState<string[]>([""]);
  const [busy, setBusy] = useState(false);
  const cleaned = questions.map((q) => q.trim()).filter(Boolean);
  const ok = feedback.trim().length > 0 || cleaned.length > 0;
  const submit = async (): Promise<void> => {
    setBusy(true);
    try {
      await onSubmit(feedback.trim(), cleaned);
      onClose();
    } catch {
      /* the caller toasts */
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={title}
      onClose={onClose}
      wide
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={busy} disabled={!ok} onClick={submit}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="muted">{intro}</div>
      <div className="field">
        <label htmlFor="mg-feedback">Feedback</label>
        <AutoTextarea
          id="mg-feedback"
          minRows={3}
          value={feedback}
          onChange={(e) => setFeedback(e.target.value)}
          placeholder="What needs to change, in a sentence or two"
        />
      </div>
      <Field label="Questions" hint="The team sees your feedback and questions pinned at the top of their board.">
        <QuestionsEditor value={questions} onChange={setQuestions} />
      </Field>
    </Modal>
  );
}
