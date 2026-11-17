import type { ReactElement, ReactNode } from "react";
import { AutoTextarea } from "../ui/AutoTextarea";
import { Button } from "../ui/Button";
import type { QuestionActions } from "./useQuestionActions";

/** The answer form: the answer, evidence from the board to attach, and Mark answered / Can't answer.
 * `evidenceStatus` says when the evidence is still loading or why it failed. */
export function AnswerForm({
  actions,
  evidence,
  evidenceStatus,
}: {
  actions: QuestionActions;
  evidence?: readonly { id: string; caption: string }[];
  evidenceStatus?: ReactNode;
}): ReactElement {
  const { text, setText, picked, setPicked, running, send } = actions;
  return (
    <div className="qcard-form">
      <AutoTextarea
        minRows={2}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="What did you find?"
        aria-label="Answer"
        autoFocus
      />
      {evidenceStatus}
      {evidence && evidence.length > 0 && (
        <div className="qcard-ev">
          <div className="tiny muted">Attach evidence from the board</div>
          {evidence.map((e) => (
            <label key={e.id} className="check small">
              <input
                type="checkbox"
                checked={picked.includes(e.id)}
                onChange={(ev) => setPicked(ev.target.checked ? [...picked, e.id] : picked.filter((x) => x !== e.id))}
              />{" "}
              {e.caption}
            </label>
          ))}
        </div>
      )}
      <div className="row" style={{ gap: 6 }}>
        <Button
          size="sm"
          variant="primary"
          busy={running === "answered"}
          disabled={running !== null}
          onClick={() => void send("answered")}
        >
          Mark answered
        </Button>
        <Button size="sm" busy={running === "cant"} disabled={running !== null} onClick={() => void send("cant")}>
          Can't answer
        </Button>
        <Button size="sm" variant="ghost" onClick={() => actions.setAnswering(false)}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
