// Asking the coach about a team's plan, in its panel (SPEC 5): the person's own questions and the coach's answers,
// oldest first, then the box to ask another. Asking needs a model: the box is disabled, with the reason, when the coach
// can't answer the person now. A question that is refused keeps what was typed.
import { useId, useState, type ReactElement } from "react";
import { useLabels } from "../auth";
import { CoachText } from "../board/CoachText";
import type { PlanCoach, PlanCoachRun } from "../types";
import { AutoTextarea } from "../ui/AutoTextarea";
import { Button } from "../ui/Button";
import { useSubmit } from "../ui/useSubmit";
import { useCoachRequests } from "./coachData";
import { Reading } from "./CoachReview";
import { coachBlocks, runsOf } from "./coachStates";
import type { PlanSource } from "./listData";

/** The longest question the coach takes (the server says so too). */
const MAX_QUESTION_CHARS = 4000;
/** The box grows to this many lines, then scrolls. */
const MAX_ROWS = 10;

export interface CoachAskProps {
  coach: PlanCoach;
  source: PlanSource;
}

/** The person's questions and the coach's answers, and the box to ask another. */
export function CoachAsk({ coach, source }: CoachAskProps): ReactElement {
  const labels = useLabels();
  const fieldId = useId();
  const whyId = useId();
  const [text, setText] = useState("");
  const requests = useCoachRequests(source.planKey, source.team.id);
  const blocked = coachBlocks(coach, labels.intel_cell || "Intel cell").ask;
  const { submit, busy } = useSubmit(
    async () => {
      await requests.ask(text);
      setText("");
    },
    { ready: blocked === null && text.trim() !== "" },
  );
  const { asked } = runsOf(coach);
  return (
    <section className="plan-coach-ask" aria-labelledby={`${fieldId}head`}>
      <h3 className="plan-sub" id={`${fieldId}head`}>
        Ask the coach
      </h3>
      {asked.length > 0 && (
        <ol className="plan-coach-talk" aria-label="Your questions and the coach's answers">
          {asked.map((run) => (
            <Exchange key={run.id} run={run} />
          ))}
        </ol>
      )}
      <label htmlFor={fieldId} className="sr-only">
        Your question for the coach
      </label>
      <AutoTextarea
        id={fieldId}
        minRows={2}
        maxRows={MAX_ROWS}
        maxLength={MAX_QUESTION_CHARS}
        value={text}
        disabled={blocked !== null}
        aria-describedby={blocked ? whyId : undefined}
        placeholder="Which question should we work first?"
        onChange={(e) => setText(e.target.value)}
      />
      <div className="plan-coach-start">
        <Button busy={busy} disabled={blocked !== null || !text.trim()} onClick={() => void submit()}>
          Ask
        </Button>
        {blocked && (
          <span id={whyId} className="plan-meta">
            {blocked}
          </span>
        )}
      </div>
    </section>
  );
}

/** One question of the person's, and the coach's answer: Markdown, as on a board; or what stands in for it. */
function Exchange({ run }: { run: PlanCoachRun }): ReactElement {
  return (
    <li className="plan-coach-exchange">
      <p className="plan-coach-question">
        <span className="sr-only">You asked: </span>
        {run.question}
      </p>
      {run.status === "queued" && <Reading />}
      {run.answer !== null && (
        <div className="plan-coach-answer">
          <CoachText text={run.answer} />
        </div>
      )}
      {run.error && <p className="callout plan-coach-note">{run.error}</p>}
    </li>
  );
}
