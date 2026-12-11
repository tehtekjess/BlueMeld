// The coach's review of a team's plan, in its panel (SPEC 5): the button that asks for one, then the person's latest
// review: its checks (each with the plan's dialog that acts on it), then, once a model has answered, what it observed
// and one other reading of the facts; or, without one, why the review has its checks alone.
import { useId, type ReactElement } from "react";
import { useLabels } from "../auth";
import { plural } from "../format";
import type { PlanCoach, PlanCoachRun } from "../types";
import { Button } from "../ui/Button";
import { Spinner } from "../ui/Spinner";
import { useSubmit } from "../ui/useSubmit";
import { checkLine, type CheckContext } from "./coachChecks";
import { useCoachRequests } from "./coachData";
import { coachBlocks, reviewNote, runsOf } from "./coachStates";
import type { PlanSource } from "./listData";
import type { PlanDialog } from "./PlanDialogs";

export interface CoachReviewProps {
  coach: PlanCoach;
  source: PlanSource;
  ctx: CheckContext;
  /** Open the plan's dialog a check's button names. */
  onAct: (dialog: PlanDialog) => void;
}

/** Review the plan (then Review again), with why it can't be asked now; and the latest review. */
export function CoachReview({ coach, source, ctx, onAct }: CoachReviewProps): ReactElement {
  const labels = useLabels();
  const whyId = useId();
  const requests = useCoachRequests(source.planKey, source.team.id);
  const { review } = runsOf(coach);
  const blocked = coachBlocks(coach, labels.intel_cell || "Intel cell").review;
  const { submit, busy } = useSubmit(requests.review, { ready: blocked === null });
  return (
    <section className="plan-coach-review" aria-label="Review">
      <div className="plan-coach-start">
        <Button
          variant={review ? "default" : "primary"}
          busy={busy}
          disabled={blocked !== null}
          aria-describedby={blocked ? whyId : undefined}
          onClick={() => void submit()}
        >
          {review ? "Review again" : "Review the plan"}
        </Button>
        {blocked && (
          <span id={whyId} className="plan-meta">
            {blocked}
          </span>
        )}
      </div>
      {review && <ReviewResult run={review} coach={coach} ctx={ctx} onAct={onAct} />}
    </section>
  );
}

interface ReviewResultProps {
  run: PlanCoachRun;
  coach: PlanCoach;
  ctx: CheckContext;
  onAct: (dialog: PlanDialog) => void;
}

/** A review: its checks, then the model's part, or what stands in for it. */
function ReviewResult({ run, coach, ctx, onAct }: ReviewResultProps): ReactElement {
  const note = reviewNote(run, coach);
  return (
    <>
      <Checks run={run} ctx={ctx} onAct={onAct} />
      {run.status === "queued" && <Reading />}
      {note && <p className="callout plan-coach-note">{note}</p>}
      {(run.status === "ok" || run.status === "redacted") && <Observations run={run} />}
    </>
  );
}

/** "The coach is reading the plan…", while a model reviews it or answers a question. */
export function Reading(): ReactElement {
  return (
    <p className="plan-coach-reading" role="status">
      <Spinner size={12} />
      The coach is reading the plan…
    </p>
  );
}

function Checks({ run, ctx, onAct }: Omit<ReviewResultProps, "coach">): ReactElement {
  const lines = (run.checks ?? []).map((check) => checkLine(ctx, check));
  return (
    <>
      <h3 className="plan-sub">
        Checks <span className="badge">{lines.length}</span>
      </h3>
      {lines.length === 0 ? (
        <p className="plan-none">The checks found nothing to raise.</p>
      ) : (
        <ul className="plan-coach-list" aria-label="Checks">
          {lines.map((line) => (
            <li key={line.key} className="plan-coach-item">
              <div className="plan-coach-text">{line.text}</div>
              <div className="plan-meta">It read: {line.read}</div>
              {line.act && (
                <Button size="sm" onClick={() => line.act && onAct(line.act.dialog)}>
                  {line.act.label}
                </Button>
              )}
              {line.note && <div className="plan-meta">{line.note}</div>}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** What the model observed, its other reading of the facts, and that none of it changes the plan. */
function Observations({ run }: { run: PlanCoachRun }): ReactElement {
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
              <div className="plan-coach-text">{o.text}</div>
              <div className="plan-meta">It read: {o.read}</div>
            </li>
          ))}
        </ul>
      )}
      {run.reading && (
        <>
          <h3 className="plan-sub">Another reading</h3>
          <p className="plan-coach-item plan-coach-text">{run.reading}</p>
        </>
      )}
      <p className="plan-meta">
        {plural(run.observations.length + (run.reading ? 1 : 0), "suggestion")}. None of them changes the plan.
      </p>
    </>
  );
}
