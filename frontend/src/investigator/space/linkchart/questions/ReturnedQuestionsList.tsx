import type { ReactElement } from "react";
import type { ReturnedQuestions } from "@shared/types";
import { Button } from "@shared/ui/Button";
import { useExclusiveSubmit } from "@shared/ui/useSubmit";

/** Reviews that came back with questions, each question with an Add button. One question is added at a
 * time, and its Add stays busy until the list no longer offers it, so no click adds it twice. */
export function ReturnedQuestionsList({
  pending,
  onAdd,
}: {
  pending: readonly ReturnedQuestions[];
  onAdd: (r: ReturnedQuestions, question: string) => Promise<void>;
}): ReactElement {
  const { running, run } = useExclusiveSubmit<string>();
  return (
    <>
      {pending.map((r) => (
        <div key={r.review_id} className="lc-returned">
          <div>
            <b>
              <span className="mono">{r.key}</span> came back from {r.stage}
              {r.by ? ` (${r.by})` : ""} with{" "}
              {r.questions.length === 1 ? "a question" : `${r.questions.length} questions`}.
            </b>{" "}
            Add any you want the team to track here.
          </div>
          {r.questions.map((q) => {
            const key = `${r.review_id}\n${q.text}`;
            return (
              <div key={q.text} className="rq">
                <span className="grow">“{q.text}”</span>
                <Button
                  size="sm"
                  busy={running === key}
                  disabled={running !== null}
                  onClick={() => void run(key, () => onAdd(r, q.text))}
                >
                  Add
                </Button>
              </div>
            );
          })}
        </div>
      ))}
    </>
  );
}
