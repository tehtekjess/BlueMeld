// The composer's footer: the card kind, a query's platform, attach, the save state, Log a check, Add findings,
// Done.
import type { ReactElement } from "react";
import { Database, FileSearch, FileText, Paperclip, SearchX, Sparkles, StickyNote } from "lucide-react";
import { cx } from "@shared/ui/cx";
import { KeyHint } from "@shared/ui/KeyHint";
import { Seg } from "@shared/ui/Seg";
import { PLATFORMS } from "../constants";
import { COACH_MENTION, type CardDraft, type ComposerMode, type SaveState } from "./useCardDraft";

const MODES: { value: ComposerMode; label: string; icon: ReactElement }[] = [
  { value: "note", label: "Note", icon: <StickyNote size={12} /> },
  { value: "excerpt", label: "Excerpt", icon: <FileText size={12} /> },
  { value: "query", label: "Query", icon: <Database size={12} /> },
];

const SAVE_LABEL: Readonly<Record<SaveState, string>> = {
  idle: "",
  saving: "Saving…",
  saved: "Saved",
  failed: "Not saved",
};

export interface ComposerFootProps {
  mode: ComposerMode;
  onMode: (m: ComposerMode) => void;
  platform: string;
  onPlatform: (p: string) => void;
  draft: CardDraft;
  coachPaused?: boolean;
  /** The coach is still answering the person's last question, so an @coach now would be skipped. */
  coachBusy?: boolean;
  onAttach: () => void;
  /** Open Add findings (F); no button without it. */
  onFindings?: () => void;
  /** Open Log a check; no button without it. */
  onCheck?: () => void;
}

/** The footer's actions on the right: Log a check, Add findings (the main action while the box is empty), and Done
 * once there is a card to finish. */
function FootActions({
  draft,
  onFindings,
  onCheck,
}: Pick<ComposerFootProps, "draft" | "onFindings" | "onCheck">): ReactElement {
  const writing = !!draft.text.trim();
  return (
    <>
      {onCheck && (
        <button
          className="btn btn-ghost btn-sm"
          onClick={onCheck}
          title="Record a search that found nothing, or couldn't be run, so nobody runs it again"
        >
          <SearchX size={14} /> Log a check
        </button>
      )}
      {onFindings && (
        <button
          className={cx("btn btn-sm", !writing && "btn-primary")}
          onClick={onFindings}
          title="Paste what a search or a tool found, review it, save it all (F)"
        >
          <FileSearch size={14} /> Add findings
        </button>
      )}
      {writing && (
        <button className="btn btn-sm btn-primary" onClick={() => void draft.finish()}>
          Done <KeyHint k="↵" />
        </button>
      )}
    </>
  );
}

/** What the badge says of an @coach in the draft. */
function coachLabel(paused: boolean | undefined, busy: boolean | undefined): string {
  if (paused) return "the coach is paused";
  return busy ? "the coach is still answering your last question" : "coach will answer";
}

export function ComposerFoot({
  mode,
  onMode,
  platform,
  onPlatform,
  draft,
  coachPaused,
  coachBusy,
  onAttach,
  onFindings,
  onCheck,
}: ComposerFootProps): ReactElement {
  const locked = draft.locked; // a draft card's kind is fixed once it exists
  return (
    <div className="composer-foot">
      <div
        className={locked ? "seg-locked" : undefined}
        title={locked ? "The card's kind is set once it is saved; finish it to switch" : undefined}
      >
        <Seg value={mode} onChange={(m) => !locked && onMode(m)} options={MODES} />
      </div>
      {mode === "query" && (
        <select
          className="select input-sm"
          style={{ width: 140 }}
          value={platform}
          disabled={locked}
          onChange={(e) => onPlatform(e.target.value)}
          aria-label="Query platform"
        >
          {PLATFORMS.map((p) => (
            <option key={p}>{p}</option>
          ))}
        </select>
      )}
      <button className="btn btn-ghost btn-sm" onClick={onAttach} title="Attach a file or screenshot (S)">
        <Paperclip size={14} /> Attach
      </button>
      <span className="muted tiny">
        <span className={cx(draft.saving === "failed" && "save-failed")}>{SAVE_LABEL[draft.saving]}</span>
        {COACH_MENTION.test(draft.text) && (
          <span className={cx("badge", coachBusy ? "badge-warn" : "badge-coach")} style={{ marginLeft: 6 }}>
            <Sparkles size={10} /> {coachLabel(coachPaused, coachBusy)}
          </span>
        )}
      </span>
      <span className="spacer" />
      <FootActions draft={draft} onFindings={onFindings} onCheck={onCheck} />
    </div>
  );
}
