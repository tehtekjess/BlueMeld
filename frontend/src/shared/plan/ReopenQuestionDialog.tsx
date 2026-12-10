import type { ReactElement } from "react";
import type { QuestionDialogProps } from "./AnswerQuestionDialog";
import { useQuestionChanges } from "./questionData";
import { QuestionTextDialog, Said } from "./QuestionTextDialog";

/** Saying that an answered question is not actually answered, and why. It shows the answer as it is now. */
export function ReopenQuestionDialog({ q, source, onClose }: QuestionDialogProps): ReactElement {
  const changes = useQuestionChanges(source.planKey, source.team.id);
  return (
    <QuestionTextDialog
      title="Not actually answered"
      q={q}
      label="Why it is not actually answered"
      refuses={() => (q.status === "answered" ? undefined : "It is no longer marked as answered.")}
      button="Reopen the question"
      onSave={(why) => changes.reopen(q.id, why)}
      done="Question reopened"
      onClose={onClose}
    >
      {q.answer && <Said title="Its answer" said={q.answer} />}
    </QuestionTextDialog>
  );
}
