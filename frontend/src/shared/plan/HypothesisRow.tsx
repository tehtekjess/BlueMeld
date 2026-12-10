// One hypothesis on a team's plan (SPEC 2.21): its words, why, what testing has shown and the requirements it would help
// answer; its questions, beside it on a wide screen; and what waits for approval on it.
import { useId, type ReactElement } from "react";
import { Pencil, Plus } from "lucide-react";
import type { PlanHypothesis, PlanHypothesisChange, PlanQuestion, PlanRequirement } from "../types";
import { Button } from "../ui/Button";
import { cx } from "../ui/cx";
import type { DecisionWords } from "./bits";
import { ClampedText } from "./ClampedText";
import { addLabel } from "./hypotheses";
import { placesOf, type PlanRows } from "./planRows";
import { QuestionRow } from "./QuestionRow";
import { underHypothesis, type Reader } from "./questions";
import { SuggestedChange } from "./SuggestedChange";
import { mayWriteAgain } from "./suggestForm";
import { Suggestion, type SuggestionProps } from "./Suggestion";
import { VerdictBadge } from "./VerdictBadge";

/** What the toasts say of a suggested hypothesis; those of a suggested change are `bits`'s own. */
const HYPOTHESIS_WORDS: DecisionWords = {
  approved: "Hypothesis approved: it is on the plan",
  declined: "Hypothesis declined",
  withdrawn: "Your hypothesis withdrawn",
};

export interface HypothesisRowProps {
  h: PlanHypothesis;
  /** The questions that show under it. */
  questions: readonly PlanQuestion[];
  plan: PlanRows;
  /** Only what waits for approval shows. */
  onlyWaiting: boolean;
}

export function HypothesisRow({ h, questions, plan, onlyWaiting }: HypothesisRowProps): ReactElement {
  const textId = useId();
  const suggested = h.state === "suggested";
  return (
    <article className={cx("plan-hyp", suggested && "suggested")} aria-labelledby={textId} data-keeps-focus={h.id}>
      <div className="plan-hyp-cell">
        <div className="plan-hyp-head">
          <h4 id={textId} className={cx("plan-hyp-text", h.verdict === "refuted" && "refuted")} tabIndex={-1}>
            {h.text}
          </h4>
          <EditButton h={h} plan={plan} textId={textId} />
        </div>
        {h.why && <ClampedText text={`Why: ${h.why}`} className="plan-hyp-why" />}
        <HypothesisFoot h={h} plan={plan} />
        {suggested && <Suggestion item={h} said={HYPOTHESIS_WORDS} {...decisions(plan, textId)} />}
      </div>
      {!suggested && (
        <div className="plan-hyp-questions">
          <Questions h={h} questions={questions} plan={plan} onlyWaiting={onlyWaiting} />
          {!onlyWaiting && <AskButton h={h} plan={plan} textId={textId} />}
        </div>
      )}
      {h.change && <WaitingChange h={h} change={h.change} plan={plan} textId={textId} />}
    </article>
  );
}

/** What deciding on a suggestion takes: who reads it, how it is done, and the words it is about. */
function decisions(
  { reader, changes }: PlanRows,
  textId: string,
): Pick<SuggestionProps, "decides" | "changes" | "textId"> {
  return { decides: reader.decides, changes, textId };
}

/** Its questions; in place of them, when none shows, that there are none or that none waits. */
function Questions({ h, questions, plan, onlyWaiting }: HypothesisRowProps): ReactElement {
  if (questions.length > 0)
    return (
      <ul className="plan-q-list" aria-label={`Questions about: ${h.text}`}>
        {questions.map((q) => (
          <QuestionRow key={q.id} q={q} plan={plan} />
        ))}
      </ul>
    );
  const some = onlyWaiting && underHypothesis(plan.list.questions, h.id).current > 0;
  return <p className="plan-none plan-q-none">{some ? "None of its questions is waiting." : "No questions yet."}</p>;
}

interface PartProps {
  h: PlanHypothesis;
  plan: PlanRows;
  textId: string;
}

/** What testing has shown, and the requirements it would help answer. */
function HypothesisFoot({ h, plan }: Omit<PartProps, "textId">): ReactElement {
  return (
    <div className="plan-hyp-foot">
      {h.state === "current" && <VerdictBadge verdict={h.verdict} />}
      <RequirementChips ids={h.requirement_ids} requirements={plan.requirements ?? []} />
    </div>
  );
}

/** The button that puts a question under it, after the ones it has. */
function AskButton({ h, plan, textId }: PartProps): ReactElement {
  return (
    <div className="plan-q-add">
      <Button
        size="sm"
        variant="ghost"
        icon={<Plus size={14} />}
        aria-describedby={textId}
        onClick={() => plan.open({ kind: "question", under: { kind: "hypothesis", id: h.id } })}
      >
        {addLabel(plan.reader.decides, "a question")}
      </Button>
    </div>
  );
}

/** A change to it that waits for approval. */
function WaitingChange({ h, change, plan, textId }: PartProps & { change: PlanHypothesisChange }): ReactElement {
  return (
    <div className="plan-suggestion plan-hyp-change">
      <Suggestion item={change} {...decisions(plan, textId)} />
      <SuggestedChange
        h={h}
        change={change}
        groups={plan.groups}
        places={plan.requirements && placesOf(plan.requirements)}
      />
    </div>
  );
}

/** The requirements it supports, by their place on the list; each one's words are its tooltip. */
function RequirementChips({ ids, requirements }: { ids: readonly string[]; requirements: readonly PlanRequirement[] }) {
  const places = placesOf(requirements);
  const shown = requirements.filter((r) => ids.includes(r.id));
  if (shown.length === 0) return null;
  return (
    <ul className="plan-chips" aria-label="Requirements it would help answer">
      {shown.map((r) => (
        <li key={r.id} className="badge badge-outline" title={r.text}>
          Requirement {places.get(r.id)}
        </li>
      ))}
    </ul>
  );
}

/** What the reader's pencil on a hypothesis is called; none when they can't change it, or someone else's change waits
 * (one waits at a time, and it shows under the hypothesis). */
function editLabel(h: PlanHypothesis, reader: Reader): string | null {
  if (!mayWriteAgain(h, reader)) return null;
  if (h.state === "suggested") return "Edit your suggestion";
  return reader.decides ? "Edit the hypothesis" : "Suggest a change to the hypothesis";
}

/** The pencil that opens the dialog: to edit it, suggest a change to it, or write one's own suggestion again. */
function EditButton({ h, plan, textId }: PartProps): ReactElement {
  const label = editLabel(h, plan.reader);
  return (
    <span className="plan-hyp-edit">
      {label && (
        <Button
          size="sm"
          variant="ghost"
          icon={<Pencil size={14} />}
          aria-label={label}
          aria-describedby={textId}
          title={label}
          onClick={() => plan.open({ kind: "hypothesis", h })}
        />
      )}
    </span>
  );
}
