import { useId, type ReactElement } from "react";
import { useLabels, useMe } from "@shared/auth";
import { ago } from "@shared/format";
import { toast } from "@shared/toast";
import type { SuggestedRequirement } from "@shared/types";
import { Button } from "@shared/ui/Button";
import { useSubmit } from "@shared/ui/useSubmit";
import { useSuggestions, type RequirementChanges, type RequirementsKey } from "./data";

interface SuggestionsPanelProps {
  listKey: RequirementsKey;
  /** The reader approves and declines (Management). */
  adds: boolean;
  changes: RequirementChanges;
}

/** The requirements suggested and waiting for Management's approval, oldest first: Management approves or declines
 * each, and whoever suggested one may withdraw it. Hidden while none waits. */
export function SuggestionsPanel({ listKey, adds, changes }: SuggestionsPanelProps): ReactElement | null {
  const labels = useLabels();
  const q = useSuggestions(listKey);
  const headingId = useId();
  const rows = q.data ?? [];
  if (!rows.length) return null;
  return (
    <section className="panel req-waiting" aria-labelledby={headingId}>
      <div className="panel-head">
        <h3 id={headingId}>Waiting for approval ({rows.length})</h3>
        <span className="small muted">
          {adds ? "Approved, one goes to the end of the list." : `${labels.management || "Management"} approves them.`}
        </span>
      </div>
      <ul className="req-list">
        {rows.map((s) => (
          <SuggestionRow key={s.id} s={s} adds={adds} changes={changes} />
        ))}
      </ul>
    </section>
  );
}

interface SuggestionRowProps {
  s: SuggestedRequirement;
  adds: boolean;
  changes: RequirementChanges;
}

/** One suggestion: what it asks and why, who suggested it and when, and Approve and Decline, or Withdraw. */
function SuggestionRow({ s, adds, changes }: SuggestionRowProps): ReactElement {
  const mine = s.by.id === useMe().user.id;
  const textId = useId();
  return (
    <li className="req-row">
      <div className="req-main">
        <span className="req-n req-n-suggested" aria-hidden>
          +
        </span>
        <div className="req-body">
          <div className="req-top">
            <span className="req-text" id={textId}>
              {s.text}
            </span>
            <span className="badge badge-accent">Waiting for approval</span>
          </div>
          {s.why && <div className="small muted">{s.why}</div>}
          <div className="small muted">
            Suggested by {mine ? "you" : (s.by.name ?? "someone")}, {ago(s.at)}
          </div>
        </div>
        <div className="req-actions">
          {adds && <DecideButtons id={s.id} changes={changes} describedBy={textId} />}
          {mine && !adds && <WithdrawButton id={s.id} changes={changes} describedBy={textId} />}
        </div>
      </div>
    </li>
  );
}

interface ButtonsProps {
  id: string;
  changes: RequirementChanges;
  /** The id of the suggestion's text, which describes each button. */
  describedBy: string;
}

/** Approve and Decline, for Management. */
export function DecideButtons({ id, changes, describedBy }: ButtonsProps): ReactElement {
  const approve = useSubmit(async () => {
    await changes.approve(id);
    toast("Requirement approved: it is on the list");
  });
  const decline = useSubmit(async () => {
    await changes.decline(id);
    toast("Suggestion declined");
  });
  return (
    <>
      <Button size="sm" busy={approve.busy} onClick={() => void approve.submit()} aria-describedby={describedBy}>
        Approve
      </Button>
      <Button
        size="sm"
        variant="ghost"
        busy={decline.busy}
        onClick={() => void decline.submit()}
        aria-describedby={describedBy}
      >
        Decline
      </Button>
    </>
  );
}

/** Withdraw, for whoever suggested it. */
export function WithdrawButton({ id, changes, describedBy }: ButtonsProps): ReactElement {
  const withdraw = useSubmit(async () => {
    await changes.withdraw(id);
    toast("Your suggestion withdrawn");
  });
  return (
    <Button
      size="sm"
      variant="ghost"
      busy={withdraw.busy}
      onClick={() => void withdraw.submit()}
      aria-describedby={describedBy}
    >
      Withdraw
    </Button>
  );
}
