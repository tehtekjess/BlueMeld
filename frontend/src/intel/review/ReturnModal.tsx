import { useState, type ReactElement } from "react";
import { useLabels } from "@shared/auth";
import { toast, toastError } from "@shared/toast";
import { AutoTextarea } from "@shared/ui/AutoTextarea";
import { Button } from "@shared/ui/Button";
import { Field } from "@shared/ui/Field";
import { Modal } from "@shared/ui/Modal";
import type { TTPReport } from "@shared/types";
import { QuestionsEditor } from "../common/QuestionsEditor";
import { returnReport } from "./data";

interface ReturnModalProps {
  t: TTPReport;
  onClose: () => void;
  /** Called after the return succeeds, before the dialog closes. */
  onDone: () => void;
}

/** Return the report to the team with feedback and questions. */
export function ReturnModal({ t, onClose, onDone }: ReturnModalProps): ReactElement {
  const labels = useLabels();
  const [feedback, setFeedback] = useState("");
  const [questions, setQuestions] = useState<string[]>([""]);
  const [busy, setBusy] = useState(false);
  const asked = questions.map((q) => q.trim()).filter(Boolean);
  const send = async () => {
    setBusy(true);
    try {
      await returnReport(t.id, feedback, asked);
      toast("Returned to the team");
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
      wide
      title={`Return ${t.key} to the team`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={busy} disabled={!feedback.trim() && !asked.length} onClick={send}>
            Return with {asked.length} question{asked.length === 1 ? "" : "s"}
          </Button>
        </>
      }
    >
      <p className="muted small">
        The team sees "Returned by {labels.intel_cell}" on the report and a card on the board with your feedback and
        questions. The report becomes editable again and its events unfreeze.
      </p>
      <Field label="Feedback">
        <AutoTextarea
          value={feedback}
          onChange={(e) => setFeedback(e.target.value)}
          minRows={3}
          placeholder="What needs more work, in a sentence or two"
        />
      </Field>
      <Field label="Questions">
        <QuestionsEditor value={questions} onChange={setQuestions} />
      </Field>
    </Modal>
  );
}
