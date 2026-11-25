// Pieces the plan's blocks share: a change waiting for approval, and a one-line box that adds an item when Enter is
// pressed.
import { useMemo, useState, type ReactElement } from "react";
import { useLabels, useMe } from "../auth";
import { ago } from "../format";
import { toast } from "../toast";
import type { PlanTheory } from "../types";
import { Button } from "../ui/Button";
import { useSubmit } from "../ui/useSubmit";
import { ClampedText } from "./ClampedText";
import { wordDiff } from "./wordDiff";

/** "Lee Park, 10m ago": who did something on the plan, and when. */
export function byWhen(by: { name: string | null }, at: string | null): string {
  return `${by.name ?? "Someone"}, ${ago(at)}`;
}

export interface SuggestionNoteProps {
  s: PlanTheory;
  /** The working theory it would replace; none before one is written. */
  current: string | undefined;
  /** Whether the reader approves or declines it. */
  decides: boolean;
  onApprove: () => Promise<unknown>;
  onDecline: () => Promise<unknown>;
  onWithdraw: () => Promise<unknown>;
}

/** A suggested change: what it would say, its words marked against the working theory (added ones underlined,
 * removed ones struck through), who suggested it and who decides; Approve and Decline for someone who decides,
 * Withdraw for whoever suggested it. */
export function SuggestionNote({
  s,
  current,
  decides,
  onApprove,
  onDecline,
  onWithdraw,
}: SuggestionNoteProps): ReactElement {
  const labels = useLabels();
  const me = useMe();
  const parts = useMemo(() => (current === undefined ? null : wordDiff(current, s.text)), [current, s.text]);
  const mine = s.by.id === me.user.id;
  return (
    <div className="plan-suggestion">
      <div className="plan-suggestion-head">
        <span className="badge badge-accent">Waiting for approval</span>
        <span className="plan-meta grow">
          Suggested by {mine ? "you" : (s.by.name ?? "someone")}, {ago(s.at)} · {labels.management} or the{" "}
          {labels.intel_cell} decides
        </span>
        {decides && <ApproveButtons onApprove={onApprove} onDecline={onDecline} />}
        {mine && !decides && <WithdrawButton onWithdraw={onWithdraw} />}
      </div>
      <ClampedText text={s.text} className="plan-suggestion-text">
        {parts?.map((p, i) => (
          <Marked key={i} kind={p.kind} text={p.text} />
        ))}
      </ClampedText>
    </div>
  );
}

function Marked({ kind, text }: { kind: "same" | "add" | "del"; text: string }): ReactElement {
  if (kind === "add") return <ins>{text}</ins>;
  if (kind === "del") return <del>{text}</del>;
  return <>{text}</>;
}

function WithdrawButton({ onWithdraw }: { onWithdraw: () => Promise<unknown> }): ReactElement {
  const withdraw = useSubmit(async () => {
    await onWithdraw();
    toast("Your change withdrawn");
  });
  return (
    <Button size="sm" variant="ghost" busy={withdraw.busy} onClick={() => void withdraw.submit()}>
      Withdraw
    </Button>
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
