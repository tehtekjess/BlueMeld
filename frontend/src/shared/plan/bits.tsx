// Pieces the plan's blocks share: a change waiting for approval, and a one-line box that adds an item when Enter is
// pressed.
import { Fragment, useMemo, useState, type ReactElement, type ReactNode } from "react";
import { useLabels, useMe } from "../auth";
import { ago, plural } from "../format";
import { toast } from "../toast";
import type { PlanTheory } from "../types";
import { Button } from "../ui/Button";
import { useExclusiveSubmit, useSubmit } from "../ui/useSubmit";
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
  const mine = s.by.id === useMe().user.id;
  const change = useMarkedChange(current, s.text);
  return (
    <div className="plan-suggestion">
      <SuggestionHead who={mine ? "you" : (s.by.name ?? "someone")} at={s.at} size={change.size} decides={decides}>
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
  /** How much it changes, when there is a text to compare it with. */
  size?: string | null;
  /** Whether the reader decides it; anyone else is told who does. */
  decides: boolean;
  /** Approve and Decline, or Withdraw. */
  children?: ReactNode;
}

/** "Waiting for approval", who suggested it and when, how much it changes and who decides, then its buttons at the
 * right. */
export function SuggestionHead({ who, at, size, decides, children }: SuggestionHeadProps): ReactElement {
  const decider = useDecider();
  return (
    <div className="plan-suggestion-head">
      <span className="badge badge-accent">Waiting for approval</span>
      <span className="plan-meta">
        Suggested by {who}, {ago(at)}
        {size && ` · ${size}`}
        {!decides && ` · ${decider} decides`}
      </span>
      {children}
    </div>
  );
}

/** Who approves what others suggest: "Management or the Intel cell". */
export function useDecider(): string {
  const labels = useLabels();
  return `${labels.management} or the ${labels.intel_cell}`;
}

/** `after` with its changes from `before` marked word by word; as it is when the two are too long to compare. */
export function MarkedText({ before, after }: { before: string; after: string }): ReactElement {
  const parts = wordDiff(before, after);
  return parts === null ? <>{after}</> : <MarkedParts parts={parts} />;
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
        <Fragment key={i}>
          {runsOn(parts[i - 1], p) && " "}
          <Marked kind={p.kind} text={p.text} />
        </Fragment>
      ))}
    </>
  );
}

/** Whether nothing would keep a part apart from the one before it: the last words of a text have no space after
 * them, so the words that take their place would run on from them. */
function runsOn(before: DiffPart | undefined, part: DiffPart): boolean {
  return before !== undefined && before.kind !== part.kind && !/\s$/.test(before.text);
}

function Marked({ kind, text }: { kind: "same" | "add" | "del"; text: string }): ReactElement {
  if (kind === "add") return <ins>{text}</ins>;
  if (kind === "del") return <del>{text}</del>;
  return <>{text}</>;
}

/** What a toast says once something suggested is decided, or taken back. */
export interface DecisionWords {
  approved: string;
  declined: string;
  withdrawn: string;
}

const CHANGE_WORDS: DecisionWords = {
  approved: "Change approved",
  declined: "Change declined",
  withdrawn: "Your change withdrawn",
};

interface DecisionButtonProps {
  said?: DecisionWords;
  /** The id of what it decides, which describes each button where a page shows several. */
  describedBy?: string;
}

/** Withdraw, for whoever suggested it. */
export function WithdrawButton({
  onWithdraw,
  said = CHANGE_WORDS,
  describedBy,
}: DecisionButtonProps & { onWithdraw: () => Promise<unknown> }): ReactElement {
  const withdraw = useSubmit(async () => {
    await onWithdraw();
    toast(said.withdrawn);
  });
  return (
    <Button
      size="sm"
      variant="ghost"
      busy={withdraw.busy}
      aria-describedby={describedBy}
      onClick={() => void withdraw.submit()}
    >
      Withdraw
    </Button>
  );
}

/** Approve and Decline, for a suggestion; one at a time. */
export function ApproveButtons({
  onApprove,
  onDecline,
  said = CHANGE_WORDS,
  describedBy,
}: DecisionButtonProps & { onApprove: () => Promise<unknown>; onDecline: () => Promise<unknown> }): ReactElement {
  const { running, run } = useExclusiveSubmit<"approve" | "decline">();
  const decide = (which: "approve" | "decline", action: () => Promise<unknown>, words: string): void =>
    void run(which, async () => {
      await action();
      toast(words);
    });
  return (
    <div className="plan-row-actions">
      <Button
        size="sm"
        busy={running === "approve"}
        disabled={running !== null}
        aria-describedby={describedBy}
        onClick={() => decide("approve", onApprove, said.approved)}
      >
        Approve
      </Button>
      <Button
        size="sm"
        variant="ghost"
        busy={running === "decline"}
        disabled={running !== null}
        aria-describedby={describedBy}
        onClick={() => decide("decline", onDecline, said.declined)}
      >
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
