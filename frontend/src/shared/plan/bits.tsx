// Pieces the plan's blocks share: a change waiting for approval, and a one-line box that adds an item when Enter is
// pressed.
import { useMemo, useState, type ReactElement, type ReactNode } from "react";
import { useLabels, useMe } from "../auth";
import { ago, plural } from "../format";
import { toast } from "../toast";
import type { PlanTheory } from "../types";
import { Button } from "../ui/Button";
import { useSubmit } from "../ui/useSubmit";
import { ClampedText } from "./ClampedText";
import { changeSize, fromFirstChange, wordDiff, type DiffPart } from "./wordDiff";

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
  const mine = s.by.id === useMe().user.id;
  const change = useMarkedChange(current, s.text);
  return (
    <div className="plan-suggestion">
      <SuggestionHead
        who={mine ? "you" : (s.by.name ?? "someone")}
        at={s.at}
        size={change.size}
        decider={`${labels.management} or the ${labels.intel_cell}`}
      >
        {decides && <ApproveButtons onApprove={onApprove} onDecline={onDecline} />}
        {mine && !decides && <WithdrawButton onWithdraw={onWithdraw} />}
      </SuggestionHead>
      <ClampedText text={s.text} className="plan-suggestion-text" excerpt={change.excerpt}>
        {change.whole}
      </ClampedText>
    </div>
  );
}

interface MarkedChange {
  /** The whole suggested text, its words marked; none with no theory to compare it with, or one too long to compare. */
  whole: ReactNode;
  /** What a folded view shows: "…" and the passage from just before the first change; none when that is the start. */
  excerpt: ReactNode;
  /** "adds 21 words", when there is a theory to compare it with. */
  size: string | null;
}

/** A suggested text marked against the working theory it would replace. */
function useMarkedChange(current: string | undefined, text: string): MarkedChange {
  return useMemo(() => {
    const parts = current === undefined ? null : wordDiff(current, text);
    if (parts === null) return { whole: undefined, excerpt: undefined, size: null };
    const lead = fromFirstChange(parts);
    return {
      whole: <MarkedParts parts={parts} />,
      excerpt: lead.cut ? <MarkedParts parts={lead.parts} lead="… " /> : undefined,
      size: sizeOf(parts),
    };
  }, [current, text]);
}

interface SuggestionHeadProps {
  who: string;
  at: string | null;
  /** How much it changes, when there is a theory to compare it with. */
  size: string | null;
  /** Who decides: "Management or the Intel cell". */
  decider: string;
  /** Approve and Decline, or Withdraw. */
  children: ReactNode;
}

/** "Waiting for approval", who suggested it and when, how much it changes and who decides, then its buttons. */
function SuggestionHead({ who, at, size, decider, children }: SuggestionHeadProps): ReactElement {
  return (
    <div className="plan-suggestion-head">
      <span className="badge badge-accent">Waiting for approval</span>
      <span className="plan-meta">
        Suggested by {who}, {ago(at)}
        {size && ` · ${size}`} · {decider} decides
      </span>
      {children}
    </div>
  );
}

/** "adds 21 words", "removes 3 words", or both. */
function sizeOf(parts: readonly DiffPart[]): string {
  const { added, removed } = changeSize(parts);
  const said = [added && `adds ${plural(added, "word")}`, removed && `removes ${plural(removed, "word")}`];
  return said.filter(Boolean).join(", ") || "no change in words";
}

/** The change's words, added ones underlined and removed ones struck through; `lead` before them for an excerpt. */
function MarkedParts({ parts, lead }: { parts: readonly DiffPart[]; lead?: string }): ReactElement {
  return (
    <>
      {lead}
      {parts.map((p, i) => (
        <Marked key={i} kind={p.kind} text={p.text} />
      ))}
    </>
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
