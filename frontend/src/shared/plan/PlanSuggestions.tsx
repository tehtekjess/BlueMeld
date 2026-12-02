// The suggested requirements waiting for approval, on a team's plan (SPEC 8): under their own heading, the first
// few and Show all, each with Approve and Decline for Management or Withdraw for whoever suggested it.
import { useId, useState, type ReactElement } from "react";
import { useMe } from "../auth";
import { ago } from "../format";
import type { RequirementChanges } from "../requirements/data";
import { DecideButtons, WithdrawButton } from "../requirements/SuggestionsPanel";
import { MAX_REQUIREMENTS, SUGGESTIONS_SHOWN } from "../requirements/words";
import type { PlanRequirements, SuggestedRequirement } from "../types";
import { Button } from "../ui/Button";

/** Whether Management's list is full: it adds or approves no more until one is closed. */
export function fullFor(d: PlanRequirements): boolean {
  return d.adds && d.requirements.length >= MAX_REQUIREMENTS;
}

interface PlanSuggestionsProps {
  d: PlanRequirements;
  /** Management's list is full: Approve waits until one is closed. */
  full: boolean;
  changes: RequirementChanges;
  onOpen: (id: string) => void;
}

/** "Waiting for approval (N)" and the suggestions, oldest first; nothing while none waits. */
export function PlanSuggestions({ d, full, changes, onOpen }: PlanSuggestionsProps): ReactElement | null {
  const [all, setAll] = useState(false);
  const rows = d.suggestions;
  if (!rows.length) return null;
  return (
    <div className="col plan-req-waiting">
      <h3 className="plan-sub">Waiting for approval ({rows.length})</h3>
      <ul className="plan-req-list" aria-label="Suggested requirements">
        {(all ? rows : rows.slice(0, SUGGESTIONS_SHOWN)).map((s) => (
          <SuggestionLine key={s.id} s={s} adds={d.adds} full={full} changes={changes} onOpen={() => onOpen(s.id)} />
        ))}
      </ul>
      {rows.length > SUGGESTIONS_SHOWN && (
        <Button size="sm" variant="ghost" className="plan-show-all" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show the first three" : `Show all ${rows.length}`}
        </Button>
      )}
    </div>
  );
}

interface SuggestionLineProps {
  s: SuggestedRequirement;
  adds: boolean;
  full: boolean;
  changes: RequirementChanges;
  onOpen: () => void;
}

/** A suggestion waiting: what it asks, who suggested it; Approve and Decline for Management, Withdraw for whoever
 * suggested it. It opens to its details. */
function SuggestionLine({ s, adds, full, changes, onOpen }: SuggestionLineProps): ReactElement {
  const mine = s.by.id === useMe().user.id;
  const textId = useId();
  return (
    <li className="plan-req suggested">
      <button type="button" className="plan-req-main" onClick={onOpen}>
        <span className="plan-req-n" aria-hidden>
          +
        </span>
        <span className="plan-req-body">
          <span className="plan-req-text" id={textId}>
            <span className="sr-only">Suggested requirement: </span>
            {s.text}
          </span>
          <span className="plan-meta">
            Suggested by {mine ? "you" : (s.by.name ?? "someone")}, {ago(s.at)}
          </span>
        </span>
      </button>
      {(adds || mine) && (
        <div className="plan-row-actions plan-req-actions">
          {adds ? (
            <DecideButtons id={s.id} full={full} changes={changes} describedBy={textId} />
          ) : (
            <WithdrawButton id={s.id} changes={changes} describedBy={textId} />
          )}
        </div>
      )}
    </li>
  );
}
