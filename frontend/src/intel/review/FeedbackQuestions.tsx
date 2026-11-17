import type { ReactElement } from "react";

/** The numbered questions a return or recall came with; nothing when there are none. */
export function FeedbackQuestions({ questions }: { questions: string[] }): ReactElement | null {
  if (!questions.length) return null;
  return (
    <ol className="sys-questions">
      {questions.map((x, i) => (
        <li key={i}>{x}</li>
      ))}
    </ol>
  );
}
