// Asking the coach about a team's plan, in its panel (SPEC 5): the person's own questions and the coach's answers,
// oldest first, then the box to ask another. Asking needs a model: when the coach can't answer the person for a
// while (the pause, the policy, their choice of the question bank, their allowance), the reason takes the box's place;
// while it is still answering them, the box stays to write in and Ask says why it waits. What is typed is kept by the
// panel's opener, so closing the panel loses nothing, and a question that is refused keeps it too. An answer that
// didn't come says why, with Try again, which asks the same question again.
import { useId, type ReactElement } from "react";
import { CoachText } from "../board/CoachText";
import type { PlanWords } from "../board/coachLinks";
import type { PlanCoachRun } from "../types";
import { AutoTextarea } from "../ui/AutoTextarea";
import { Button } from "../ui/Button";
import { Callout } from "../ui/Callout";
import { useSubmit } from "../ui/useSubmit";
import { answering, useCoachRequests } from "./coachData";
import { RunCallout, Working } from "./CoachReview";
import { runNote, runsOf, type CoachBlocks, type CoachNow, type StateNames } from "./coachStates";
import type { PlanSource } from "./listData";

/** The longest question the coach takes (the server says so too). */
const MAX_QUESTION_CHARS = 4000;
/** The box grows to this many lines, then scrolls. */
const MAX_ROWS = 10;

/** The question being written, kept by whoever opens the panel. */
export interface Draft {
  text: string;
  set: (text: string) => void;
}

export interface CoachAskProps {
  now: CoachNow;
  blocks: CoachBlocks;
  names: StateNames;
  source: PlanSource;
  words: PlanWords;
  draft: Draft;
  /** Read the coach again. */
  recheck: () => void;
}

/** The person's questions and the coach's answers, and the box to ask another. */
export function CoachAsk({ now, blocks, names, source, words, draft, recheck }: CoachAskProps): ReactElement {
  const fieldId = useId();
  const requests = useCoachRequests(source.planKey, source.team.id);
  const blocked = blocks.ask;
  const { submit, busy } = useSubmit(
    async (question: string, typed: boolean) => {
      await requests.ask(question);
      if (typed) draft.set("");
    },
    { ready: blocked === null },
  );
  const { asked } = runsOf(now.coach);
  const retry = blocked === null ? (run: PlanCoachRun) => () => void submit(run.question ?? "", false) : null;
  return (
    <section className="plan-coach-ask" aria-labelledby={`${fieldId}head`}>
      <h3 className="plan-sub" id={`${fieldId}head`}>
        Ask the coach
      </h3>
      {asked.length > 0 && (
        <ol className="plan-coach-talk" aria-label="Your questions and the coach's answers">
          {asked.map((run) => (
            <Exchange
              key={run.id}
              run={run}
              now={now}
              names={names}
              words={words}
              retry={retry?.(run) ?? null}
              recheck={recheck}
            />
          ))}
        </ol>
      )}
      {blocked?.lasting ? (
        <Callout tone={now.coach.paused ? "warn" : "info"}>{blocked.text}</Callout>
      ) : (
        <AskBox
          fieldId={fieldId}
          draft={draft}
          why={blocked?.text ?? null}
          busy={busy}
          onAsk={() => void submit(draft.text, true)}
        />
      )}
    </section>
  );
}

interface AskBoxProps {
  fieldId: string;
  draft: Draft;
  /** Why Ask waits (the coach is still answering the person); null when it doesn't. */
  why: string | null;
  busy: boolean;
  onAsk: () => void;
}

/** The box to write a question in, and Ask, with why it waits when it does. */
function AskBox({ fieldId, draft, why, busy, onAsk }: AskBoxProps): ReactElement {
  const whyId = useId();
  return (
    <>
      <label htmlFor={fieldId} className="sr-only">
        Your question for the coach
      </label>
      <AutoTextarea
        id={fieldId}
        minRows={2}
        maxRows={MAX_ROWS}
        maxLength={MAX_QUESTION_CHARS}
        value={draft.text}
        placeholder="Your question about the plan"
        onChange={(e) => draft.set(e.target.value)}
      />
      <div className="plan-coach-start">
        <Button
          busy={busy}
          disabled={why !== null || !draft.text.trim()}
          aria-describedby={why ? whyId : undefined}
          onClick={onAsk}
        >
          Ask
        </Button>
        {why && (
          <span id={whyId} className="plan-meta">
            {why}
          </span>
        )}
      </div>
    </>
  );
}

interface ExchangeProps {
  run: PlanCoachRun;
  now: CoachNow;
  names: StateNames;
  words: PlanWords;
  /** Ask the same question again; null while a question can't be asked. */
  retry: (() => void) | null;
  recheck: () => void;
}

/** One question of the person's, and the coach's answer: Markdown, as on a board, with what it cites of the plan in
 * the items' words; or why it has none. */
function Exchange({ run, now, names, words, retry, recheck }: ExchangeProps): ReactElement {
  const note = runNote(run, now, names);
  return (
    <li className="plan-coach-exchange">
      <p className="plan-coach-question">
        <span className="sr-only">You asked: </span>
        {run.question}
      </p>
      {answering(run, now.coach, now.waits) && <Working text="The coach is answering…" />}
      {run.answer !== null && (
        <div className="plan-coach-answer">
          <CoachText text={run.answer} words={words} />
        </div>
      )}
      {note && <RunCallout note={note} retry={retry} recheck={recheck} />}
    </li>
  );
}
