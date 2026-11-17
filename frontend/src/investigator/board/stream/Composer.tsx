// The capture box under the stream: notes, log excerpts, queries, pasted and dropped files; Log a check and Add
// findings open their dialogs.
import {
  forwardRef,
  useImperativeHandle,
  useRef,
  useState,
  type ClipboardEvent,
  type ReactElement,
  type RefObject,
} from "react";
import { api } from "@shared/api";
import { toast, toastError } from "@shared/toast";
import type { Card } from "@shared/types";
import { hasTimestamp, useMyCoach } from "../../data";
import { CoachLine } from "./CoachLine";
import { ComposerFoot } from "./ComposerFoot";
import { useCardDraft, type CardDraft, type ComposerMode } from "./useCardDraft";

export interface ComposerHandle {
  /** Focus the box; with `text`, put it in the box first (a hand-off such as Join's ?paste=). */
  focus: (text?: string) => void;
  /** Open the file picker, offering `accept` (any file when empty). */
  pickFile: (accept?: string) => void;
}

export interface ComposerProps {
  invId: string;
  disabled?: boolean;
  disabledReason?: string;
  replyTo?: Card | null;
  onClearReply?: () => void;
  onDraftCard?: (id: string | null) => void;
  onChanged: () => void;
  onExcerpt?: (card: Card) => void;
  /** The Intel cell paused the coach: an @coach in a card is saved but not answered. */
  coachPaused?: boolean;
  /** Open Add findings; the footer offers it only with this. */
  onFindings?: () => void;
  /** Open Log a check; the footer offers it only with this. */
  onCheck?: () => void;
}

const PLATFORM_KEY = "bluemeld.query.platform";
const DEFAULT_PLATFORM = "Splunk";
/** Pasted text with at least this many non-blank lines becomes an excerpt card at once. */
const EXCERPT_MIN_LINES = 2;
/** Or a pasted timestamp in text longer than this. */
const TIMESTAMPED_MIN_CHARS = 30;
/** The box grows with its text between these heights, in lines. */
const MIN_ROWS = 2;
const MAX_ROWS = 10;
/** The start of the replied-to card shown above the box. */
const REPLY_PREVIEW_CHARS = 80;

const PLACEHOLDER: Readonly<Record<ComposerMode, string>> = {
  query: "Paste or write the query you ran (Enter to finish, Shift+Enter for a new line)",
  excerpt: "Paste log lines or tool output; kept verbatim (Enter to finish)",
  note: "Type a note, paste logs or a screenshot, drop files… (Enter to finish, Shift+Enter for a new line, @coach to ask)",
};

function storedPlatform(): string {
  try {
    return localStorage.getItem(PLATFORM_KEY) || DEFAULT_PLATFORM;
  } catch {
    return DEFAULT_PLATFORM;
  }
}

function storePlatform(platform: string): void {
  try {
    localStorage.setItem(PLATFORM_KEY, platform);
  } catch {
    /* a convenience only */
  }
}

/** Pasted text that becomes an excerpt card at once: several lines, or a timestamped line. */
function isExcerpt(pasted: string): boolean {
  const lines = pasted.split(/\r?\n/).filter((l) => l.trim()).length;
  return lines >= EXCERPT_MIN_LINES || (hasTimestamp(pasted) && pasted.length > TIMESTAMPED_MIN_CHARS);
}

/** Upload files as evidence, one at a time; each failure is shown and the rest still go. */
async function uploadFiles(invId: string, files: FileList | File[]): Promise<void> {
  for (const f of Array.from(files)) {
    try {
      await api.upload(`/investigations/${invId}/evidence`, { file: f, caption: "", body: "" });
      toast(`${f.type.startsWith("image/") ? "Screenshot" : "File"} added as evidence (hashed)`);
    } catch (e) {
      toastError(e);
    }
  }
}

/** Save pasted text as a finished excerpt card. */
async function saveExcerpt(invId: string, pasted: string): Promise<Card> {
  const c = await api.post<Card>(`/investigations/${invId}/cards`, {
    body: pasted.replace(/\r\n/g, "\n"),
    kind: "excerpt",
  });
  // the server locks a new card for its author; the lock lapses on its own if this fails
  api.del(`/cards/${c.id}/lock`).catch(() => undefined);
  return c;
}

function ReplyLine({ card, onClear }: { card: Card; onClear?: () => void }): ReactElement {
  return (
    <div className="composer-reply">
      Replying to {card.author_name}: <span className="muted ellipsis">{card.body.slice(0, REPLY_PREVIEW_CHARS)}</span>
      <button className="linklike small" onClick={onClear}>
        cancel
      </button>
    </div>
  );
}

/** Uploading files, and turning pasted multi-line text into an excerpt card at once. */
function useCapture(o: {
  invId: string;
  mode: ComposerMode;
  draft: CardDraft;
  onChanged: () => void;
  onExcerpt?: (card: Card) => void;
}): {
  upload: (files: FileList | File[]) => Promise<void>;
  onPaste: (e: ClipboardEvent<HTMLTextAreaElement>) => Promise<void>;
} {
  const upload = async (files: FileList | File[]): Promise<void> => {
    await uploadFiles(o.invId, files);
    o.onChanged();
  };
  const onPaste = async (e: ClipboardEvent<HTMLTextAreaElement>): Promise<void> => {
    const files = Array.from(e.clipboardData.files);
    if (files.length) {
      e.preventDefault();
      await upload(files);
      return;
    }
    if (o.mode === "query") return; // a pasted query stays in the box with its platform
    const pasted = e.clipboardData.getData("text/plain");
    if (o.draft.text.trim() || o.draft.locked || !isExcerpt(pasted)) return;
    e.preventDefault();
    try {
      const c = await saveExcerpt(o.invId, pasted);
      o.onChanged();
      o.onExcerpt?.(c);
    } catch (err) {
      toastError(err);
    }
  };
  return { upload, onPaste };
}

interface ComposerInputProps {
  taRef: RefObject<HTMLTextAreaElement | null>;
  mode: ComposerMode;
  draft: CardDraft;
  onPaste: (e: ClipboardEvent<HTMLTextAreaElement>) => Promise<void>;
}

/** The text box: Enter finishes the card (Shift+Enter is a new line), Escape leaves the box. */
function ComposerInput({ taRef, mode, draft, onPaste }: ComposerInputProps): ReactElement {
  return (
    <textarea
      ref={taRef}
      className={`composer-input${mode !== "note" ? " mono" : ""}`}
      value={draft.text}
      rows={Math.min(MAX_ROWS, Math.max(MIN_ROWS, draft.text.split("\n").length))}
      placeholder={PLACEHOLDER[mode]}
      onChange={(e) => draft.change(e.target.value)}
      onPaste={onPaste}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
          e.preventDefault();
          void draft.finish();
        } else if (e.key === "Escape") e.currentTarget.blur();
      }}
      aria-label="New card"
    />
  );
}

/** The capture box. Typing autosaves a card on every pause (no save button); Enter finishes
 * it. A note, a log excerpt, or a query (with its platform). Pasted multi-line text becomes an
 * excerpt card at once; pasted or dropped files become evidence cards. */
export const Composer = forwardRef<ComposerHandle, ComposerProps>(function Composer(props, ref): ReactElement {
  const { invId, disabled, disabledReason, replyTo, onClearReply, onChanged, onExcerpt, coachPaused } = props;
  const [mode, setMode] = useState<ComposerMode>("note");
  const [platform, setPlatform] = useState(storedPlatform);
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const draft = useCardDraft({
    invId,
    mode,
    platform,
    replyTo,
    onDraftCard: props.onDraftCard,
    onChanged,
    onFinished: () => {
      if (mode === "excerpt") setMode("note");
      onClearReply?.();
    },
  });
  const pickFile = (accept?: string): void => {
    if (!fileRef.current) return;
    fileRef.current.accept = accept || "";
    fileRef.current.click();
  };
  useImperativeHandle(ref, () => ({
    focus: (t?: string) => {
      if (t !== undefined) draft.put(t); // a hand-off is text like any typed text: Enter or Done saves it
      setTimeout(() => taRef.current?.focus(), 0);
    },
    pickFile,
  }));

  const { upload, onPaste } = useCapture({ invId, mode, draft, onChanged, onExcerpt });
  const coach = useMyCoach();

  if (disabled)
    return (
      <div className="composer disabled">
        <span className="muted small">{disabledReason || "This board is read-only."}</span>
      </div>
    );
  return (
    <div
      className="composer"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) e.preventDefault();
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        void upload(e.dataTransfer.files);
      }}
    >
      {replyTo && <ReplyLine card={replyTo} onClear={onClearReply} />}
      <CoachLine invId={invId} />
      <ComposerInput taRef={taRef} mode={mode} draft={draft} onPaste={onPaste} />
      <ComposerFoot
        mode={mode}
        onMode={setMode}
        platform={platform}
        onPlatform={(p) => {
          setPlatform(p);
          storePlatform(p);
        }}
        draft={draft}
        coachPaused={coachPaused}
        coachBusy={coach.busy}
        onAttach={() => pickFile("")}
        onFindings={props.onFindings}
        onCheck={props.onCheck}
      />
      <input
        ref={fileRef}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          const input = e.target;
          if (!input.files) return;
          void upload(input.files).then(() => {
            input.value = "";
          });
        }}
      />
    </div>
  );
});
