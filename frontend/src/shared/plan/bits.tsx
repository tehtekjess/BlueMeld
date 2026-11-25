// Pieces the plan's blocks share: a change waiting for approval, and a one-line box that adds an item when Enter is
// pressed.
import { useState, type ReactElement } from "react";
import { ago } from "../format";
import { toast } from "../toast";
import { Button } from "../ui/Button";
import { useSubmit } from "../ui/useSubmit";
import type { PlanTheory } from "../types";

/** "Lee Park, 10m ago": who did something on the plan, and when. */
export function byWhen(by: { name: string | null }, at: string | null): string {
  return `${by.name ?? "Someone"}, ${ago(at)}`;
}

export interface SuggestionNoteProps {
  s: PlanTheory;
  /** Whether the reader approves or declines it. */
  decides: boolean;
  onApprove: () => Promise<unknown>;
  onDecline: () => Promise<unknown>;
}

/** A suggested change: what it says, who suggested it, and Approve and Decline for someone who decides. */
export function SuggestionNote({ s, decides, onApprove, onDecline }: SuggestionNoteProps): ReactElement {
  return (
    <div className="plan-suggestion">
      <div className="grow">
        <div className="plan-suggestion-head">
          <span className="badge badge-accent">Waiting for approval</span>
          <span className="plan-meta">Suggested by {byWhen(s.by, s.at)}</span>
        </div>
        <p className="plan-suggestion-text">{s.text}</p>
      </div>
      {decides && <ApproveButtons onApprove={onApprove} onDecline={onDecline} />}
    </div>
  );
}

/** Approve and Decline, for a suggestion. */
export function ApproveButtons({
  onApprove,
  onDecline,
}: {
  onApprove: () => Promise<unknown>;
  onDecline: () => Promise<unknown>;
}): ReactElement {
  const approve = useSubmit(async () => {
    await onApprove();
    toast("Change approved");
  });
  const decline = useSubmit(async () => {
    await onDecline();
    toast("Change declined");
  });
  return (
    <div className="plan-row-actions">
      <Button size="sm" busy={approve.busy} onClick={() => void approve.submit()}>
        Approve
      </Button>
      <Button size="sm" variant="ghost" busy={decline.busy} onClick={() => void decline.submit()}>
        Decline
      </Button>
    </div>
  );
}

/** A box that adds what is typed in it when Enter is pressed, and empties once it is saved; what was typed stays when
 * saving fails. */
export function AddLine({ label, onAdd }: { label: string; onAdd: (text: string) => Promise<unknown> }): ReactElement {
  const [text, setText] = useState("");
  const add = useSubmit(
    async () => {
      await onAdd(text.trim());
      setText("");
    },
    { ready: text.trim() !== "" },
  );
  return (
    <input
      className="input plan-add"
      value={text}
      placeholder={`${label} and press Enter`}
      aria-label={label}
      aria-busy={add.busy}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.repeat) void add.submit();
      }}
    />
  );
}
