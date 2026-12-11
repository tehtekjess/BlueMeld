// The coach's review of a team's plan, in its panel (SPEC 5): the button that asks for one, then the person's latest
// review: its checks (CoachCheckList.tsx), then, once a model has answered, what it observed and one other reading of
// the facts; or, without them, why, in the kit's callout, with Try again for a review that failed.
import { useId, type ReactElement } from "react";
import { plural } from "../format";
import type { PlanCoachRun } from "../types";
import { Button } from "../ui/Button";
import { Callout } from "../ui/Callout";
import { Spinner } from "../ui/Spinner";
import { useSubmit } from "../ui/useSubmit";
import { CoachInline } from "../board/CoachText";
import type { PlanWords } from "../board/coachLinks";
import type { CheckContext } from "./coachChecks";
import { CoachCheckList, orderedChecks, type CoachCheckListProps } from "./CoachCheckList";
import { answering, useCoachRequests } from "./coachData";
import { runNote, runsOf, type CoachBlocks, type CoachNow, type RunNote, type StateNames } from "./coachStates";
import type { PlanSource } from "./listData";

export interface CoachReviewProps {
  now: CoachNow;
  blocks: CoachBlocks;
  names: StateNames;
  /** The callout that says the coach is paused, which the button points to while it is. */
  pausedId: string;
  source: PlanSource;
  ctx: CheckContext;
  words: PlanWords;
  onAct: CoachCheckListProps["onAct"];
  /** Read the coach again. */
  recheck: () => void;
}

/** Review the plan (then Review again), with why it can't be asked now; and the latest review. */
export function CoachReview(props: CoachReviewProps): ReactElement {
  const { now, blocks, pausedId, source } = props;
  const whyId = useId();
  const requests = useCoachRequests(source.planKey, source.team.id);
  const { review } = runsOf(now.coach);
  const blocked = blocks.review;
  const { submit, busy } = useSubmit(requests.review, { ready: blocked === null });
  const paused = blocked !== null && now.coach.paused;
  // the pause is said at the top of the panel; anything else that holds the review, beside its button
  let describedBy: string | undefined;
  if (blocked) describedBy = paused ? pausedId : whyId;
  return (
    <section className="plan-coach-review" aria-label="Review">
      <div className="plan-coach-start">
        <Button
          variant={review ? "default" : "primary"}
          busy={busy}
          disabled={blocked !== null}
          aria-describedby={describedBy}
          onClick={() => void submit()}
        >
          {review ? "Review again" : "Review the plan"}
        </Button>
        {blocked && !paused && (
          <span id={whyId} className="plan-meta">
            {blocked.text}
          </span>
        )}
      </div>
      {review ? (
        <ReviewResult {...props} run={review} retry={blocked === null ? () => void submit() : null} />
      ) : (
        <p className="plan-meta">
          A review lists what the plan doesn&apos;t cover yet: a tactic with TTP reports and no hypothesis, an
          assumption nothing tests, a hypothesis with no question, a requirement nothing works toward.
        </p>
      )}
    </section>
  );
}

interface ReviewResultProps extends CoachReviewProps {
  run: PlanCoachRun;
  /** Review again from a failed review's callout; null while a review can't be asked. */
  retry: (() => void) | null;
}

/** A review: its checks, then the model's part, or what stands in for it. */
function ReviewResult({ run, now, names, ctx, words, onAct, recheck, retry }: ReviewResultProps): ReactElement {
  const note = runNote(run, now, names);
  return (
    <>
      <CoachCheckList run={run} ctx={ctx} onAct={onAct} />
      {answering(run, now.coach, now.waits) && <Working text="The coach is reading the plan…" />}
      {note && <RunCallout note={note} retry={retry} recheck={recheck} />}
      {(run.status === "ok" || run.status === "redacted") && <Observations run={run} words={words} />}
      <ReviewCount run={run} ctx={ctx} />
    </>
  );
}

/** "The coach is reading the plan…" or "The coach is answering…", while a model works on a run. */
export function Working({ text }: { text: string }): ReactElement {
  return (
    <p className="plan-coach-reading" role="status">
      <Spinner size={12} />
      {text}
    </p>
  );
}

/** Why a run has no answer from a model, in the kit's callout, with what to do about it. */
export function RunCallout({
  note,
  retry,
  recheck,
}: {
  note: RunNote;
  retry: (() => void) | null;
  recheck: () => void;
}): ReactElement {
  return (
    <Callout
      tone={note.tone}
      action={<NoteAction note={note} retry={retry} recheck={recheck} />}
      className="plan-coach-note"
    >
      {note.text}
    </Callout>
  );
}

/** What a run's callout offers: Check again when the coach couldn't be read, Try again when the run can be asked
 * again now, or nothing. */
function NoteAction({
  note,
  retry,
  recheck,
}: {
  note: RunNote;
  retry: (() => void) | null;
  recheck: () => void;
}): ReactElement | null {
  if (note.offer === "recheck")
    return (
      <Button size="sm" onClick={recheck}>
        Check again
      </Button>
    );
  if (note.offer !== "retry" || !retry) return null;
  return (
    <Button size="sm" onClick={retry}>
      Try again
    </Button>
  );
}

/** What the model observed, and its other reading of the facts. */
function Observations({ run, words }: { run: PlanCoachRun; words: PlanWords }): ReactElement {
  return (
    <>
      <h3 className="plan-sub">
        Observations <span className="badge">{run.observations.length}</span>
      </h3>
      {run.observations.length === 0 ? (
        <p className="plan-none">The coach had nothing to add to the checks.</p>
      ) : (
        <ul className="plan-coach-list" aria-label="Observations">
          {run.observations.map((o, i) => (
            // a review's observations never change once kept, so their places are their keys
            <li key={i} className="plan-coach-item">
              <div className="plan-coach-text">
                <CoachInline text={o.text} words={words} />
              </div>
              <div className="plan-meta">It read: {o.read}</div>
            </li>
          ))}
        </ul>
      )}
      {run.reading && (
        <>
          <h3 className="plan-sub">
            Another reading <span className="badge">1</span>
          </h3>
          <ul className="plan-coach-list" aria-label="Another reading">
            <li className="plan-coach-item">
              <div className="plan-coach-text">
                <CoachInline text={run.reading} words={words} />
              </div>
            </li>
          </ul>
        </>
      )}
    </>
  );
}

/** What the review has in all, the checks still open with the model's part, and that none of it changes the plan. */
function ReviewCount({ run, ctx }: { run: PlanCoachRun; ctx: CheckContext }): ReactElement {
  const open = orderedChecks(run, ctx).filter((l) => l.state === "open").length;
  const parts = [plural(open, "open check")];
  if (run.status === "ok" || run.status === "redacted") {
    parts.push(plural(run.observations.length, "observation"));
    if (run.reading) parts.push("another reading");
  }
  const all = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1] ?? ""}` : parts[0];
  return <p className="plan-meta">This review: {all}. None of it changes the plan.</p>;
}
