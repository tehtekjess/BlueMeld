// One hypothesis on a team's plan (SPEC 2.21): its words, why, what testing has shown, the requirements it supports,
// and what waits for approval on it.
import { useId, type ReactElement } from "react";
import { Pencil } from "lucide-react";
import { useMe } from "../auth";
import type { PlanHypothesis, PlanPerson, PlanRequirement } from "../types";
import { Button } from "../ui/Button";
import { cx } from "../ui/cx";
import { ApproveButtons, SuggestionHead, WithdrawButton, type DecisionWords } from "./bits";
import { ClampedText } from "./ClampedText";
import type { TacticGroup } from "./hypotheses";
import type { HypothesisChanges } from "./listData";
import { SuggestedChange } from "./SuggestedChange";
import { VerdictBadge } from "./VerdictBadge";

/** What each hypothesis on the list reads from the plan around it. */
export interface HypothesisList {
  /** Changes the plan at once, and approves what others suggest. */
  decides: boolean;
  groups: readonly TacticGroup[];
  /** The requirements on the list, in order; null when they couldn't be loaded. */
  requirements: readonly PlanRequirement[] | null;
  changes: HypothesisChanges;
  onEdit: (h: PlanHypothesis) => void;
}

/** What the toasts say of a suggested hypothesis; those of a suggested change are `bits`'s own. */
const HYPOTHESIS_WORDS: DecisionWords = {
  approved: "Hypothesis approved: it is on the plan",
  declined: "Hypothesis declined",
  withdrawn: "Your hypothesis withdrawn",
};

interface HypothesisRowProps {
  h: PlanHypothesis;
  plan: HypothesisList;
}

export function HypothesisRow({ h, plan }: HypothesisRowProps): ReactElement {
  const textId = useId();
  const suggested = h.state === "suggested";
  return (
    <article className={cx("plan-hyp", suggested && "suggested")} aria-labelledby={textId} data-keeps-focus={h.id}>
      <div className="plan-hyp-head">
        <h4 id={textId} className={cx("plan-hyp-text", h.verdict === "refuted" && "refuted")} tabIndex={-1}>
          {h.text}
        </h4>
        {!suggested && <VerdictBadge verdict={h.verdict} />}
        <EditButton h={h} plan={plan} textId={textId} />
      </div>
      {h.why && <ClampedText text={`Why: ${h.why}`} className="plan-hyp-why" />}
      <RequirementChips ids={h.requirement_ids} requirements={plan.requirements ?? []} />
      {suggested && <Suggestion item={h} plan={plan} textId={textId} said={HYPOTHESIS_WORDS} />}
      {h.change && (
        <div className="plan-suggestion">
          <Suggestion item={h.change} plan={plan} textId={textId} />
          <SuggestedChange
            h={h}
            change={h.change}
            groups={plan.groups}
            places={plan.requirements && placesOf(plan.requirements)}
          />
        </div>
      )}
    </article>
  );
}

/** Each requirement's place on the list, by id. */
function placesOf(requirements: readonly PlanRequirement[]): ReadonlyMap<string, number> {
  return new Map(requirements.map((r, i) => [r.id, i + 1]));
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
function editLabel(h: PlanHypothesis, decides: boolean, userId: string): string | null {
  if (h.state === "suggested") return !decides && h.by.id === userId ? "Edit your suggestion" : null;
  if (decides) return "Edit the hypothesis";
  return h.change === null || h.change.by.id === userId ? "Suggest a change to the hypothesis" : null;
}

/** The pencil that opens the dialog: to edit it, suggest a change to it, or write one's own suggestion again. */
function EditButton({ h, plan, textId }: HypothesisRowProps & { textId: string }): ReactElement {
  const label = editLabel(h, plan.decides, useMe().user.id);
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
          onClick={() => plan.onEdit(h)}
        />
      )}
    </span>
  );
}

interface SuggestionProps {
  /** The suggested hypothesis, or the suggested change. */
  item: { id: string; by: PlanPerson; at: string | null };
  plan: HypothesisList;
  textId: string;
  said?: DecisionWords;
}

/** Who suggested it and who decides, then Approve and Decline for someone who decides, or Withdraw for whoever
 * suggested it. */
function Suggestion({ item, plan, textId, said }: SuggestionProps): ReactElement {
  const mine = item.by.id === useMe().user.id;
  const { changes, decides } = plan;
  return (
    <SuggestionHead who={mine ? "you" : (item.by.name ?? "someone")} at={item.at} decides={decides}>
      {decides && (
        <ApproveButtons
          onApprove={() => changes.approve(item.id)}
          onDecline={() => changes.decline(item.id)}
          said={said}
          describedBy={textId}
        />
      )}
      {mine && !decides && (
        <WithdrawButton onWithdraw={() => changes.withdraw(item.id)} said={said} describedBy={textId} />
      )}
    </SuggestionHead>
  );
}
