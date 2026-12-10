import { useState, type ReactElement } from "react";
import type { PlanQuestion } from "../types";
import type { PlanSource } from "./listData";
import { useQuestionChanges } from "./questionData";
import { QuestionTextDialog, Said } from "./QuestionTextDialog";

export interface QuestionDialogProps {
  /** The question, as the plan has it now. */
  q: PlanQuestion;
  source: PlanSource;
  onClose: () => void;
}

/** Writing a question's answer, or answering it again, starting from the answer it has. It says why the question was
 * reopened, and shows an answer that someone else gave while this one was being written. */
export function AnswerQuestionDialog({ q, source, onClose }: QuestionDialogProps): ReactElement {
  const changes = useQuestionChanges(source.planKey, source.team.id);
  const [opened] = useState(q);
  const meanwhile = q.answer && q.answer.at !== opened.answer?.at ? q.answer : null;
  const answered = q.status === "answered" ? q.answer?.text : undefined;
  return (
    <QuestionTextDialog
      title={opened.answer ? "Answer again" : "Write the answer"}
      q={q}
      label="Answer"
      start={opened.answer?.text}
      refuses={(text) => (text !== "" && text === answered ? "This is the answer it has." : undefined)}
      button="Save the answer"
      onSave={(text) => changes.answer(q.id, text)}
      done="Answer saved"
      onClose={onClose}
    >
      {q.reopened && <Said title="Not actually answered" said={{ ...q.reopened, text: q.reopened.why }} />}
      {meanwhile && <Said title="Answered while you were writing" said={meanwhile} />}
    </QuestionTextDialog>
  );
}
