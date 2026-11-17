import { useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { CornerDownLeft, Send, X } from "lucide-react";
import { api } from "@shared/api";
import { useLabels } from "@shared/auth";
import { toastError } from "@shared/toast";
import { Button } from "@shared/ui/Button";
import { Menu } from "@shared/ui/Menu";
import { QueryView } from "@shared/ui/QueryView";
import type { Card } from "@shared/types";
import { ik } from "../../keys";

const CANNED_STALE_MS = 60_000;
/** Characters of the card being replied to shown above the box. */
const REPLY_PREVIEW_CHARS = 90;
const CANNED_MENU_WIDTH_PX = 360;

interface CannedQuestion {
  id: number;
  text: string;
  tags: string[];
}

interface NoteComposerProps {
  placeholder: string;
  /** Posts the trimmed note; a rejection is shown and keeps the text. */
  onPost: (text: string) => Promise<void>;
  replyTo?: Card | null;
  onClearReply?: () => void;
  /** Controls beside the canned questions. */
  extra?: ReactNode;
  submitLabel?: string;
}

/** The Intel note composer: plain text, canned questions, Ctrl+Enter to post. */
export function NoteComposer({
  placeholder,
  onPost,
  replyTo,
  onClearReply,
  extra,
  submitLabel = "Post",
}: NoteComposerProps): ReactElement {
  const labels = useLabels();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => {
    if (replyTo) taRef.current?.focus();
  }, [replyTo]);
  const post = async () => {
    if (!text.trim() || busy) return;
    const sent = text;
    setBusy(true);
    try {
      await onPost(sent.trim());
      setText((current) => afterPosting(current, sent));
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  const insert = (question: string) => {
    setText((t) => (t.trim() ? `${t.trim()}\n${question}` : question));
    taRef.current?.focus();
  };
  return (
    <div className="enrich">
      {replyTo && (
        <div className="enrich-reply small">
          <CornerDownLeft size={13} /> Replying to {replyTo.author_name}:{" "}
          <span className="ellipsis">{replyTo.body.slice(0, REPLY_PREVIEW_CHARS)}</span>
          <Button variant="ghost" size="sm" icon={<X size={13} />} aria-label="Cancel reply" onClick={onClearReply} />
        </div>
      )}
      <textarea
        ref={taRef}
        className="textarea enrich-input"
        rows={2}
        placeholder={`${placeholder} (Ctrl+Enter to post)`}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            void post();
          }
        }}
      />
      <div className="row-wrap">
        <CannedMenu onPick={insert} />
        {extra}
        <span className="spacer" />
        <span className="badge badge-intel">{labels.intel_cell}</span>
        <Button
          size="sm"
          variant="primary"
          icon={<Send size={13} />}
          busy={busy}
          disabled={!text.trim()}
          onClick={post}
        >
          {submitLabel}
        </Button>
      </div>
    </div>
  );
}

/** The canned questions from the Libraries, inserted on a new line. The menu opens fixed to the window: the
 * composer sits at the bottom of the stream, so it opens above the button when there is no room below. */
function CannedMenu({ onPick }: { onPick: (question: string) => void }): ReactElement {
  const canned = useQuery({
    queryKey: ik.canned,
    queryFn: () => api.get<CannedQuestion[]>("/intel/canned-questions"),
    staleTime: CANNED_STALE_MS,
  });
  return (
    <Menu
      placement="fixed"
      trigger={(open, isOpen) => (
        <Button size="sm" onClick={open} aria-expanded={isOpen}>
          Canned questions
        </Button>
      )}
      width={CANNED_MENU_WIDTH_PX}
    >
      {(close) => (
        <div className="canned-menu">
          <div className="menu-label">Insert</div>
          <QueryView
            query={canned}
            errorTitle="Could not load the canned questions"
            empty={
              <div className="muted small" style={{ padding: "6px 10px" }}>
                No canned questions yet (Libraries).
              </div>
            }
          >
            {(rows) => (
              <CannedRows
                rows={rows}
                onPick={(question) => {
                  onPick(question);
                  close();
                }}
              />
            )}
          </QueryView>
        </div>
      )}
    </Menu>
  );
}

/** The canned questions, each a button that picks it. */
function CannedRows({ rows, onPick }: { rows: CannedQuestion[]; onPick: (question: string) => void }): ReactElement {
  return (
    <>
      {rows.map((q) => (
        <button key={q.id} onClick={() => onPick(q.text)} style={{ whiteSpace: "normal" }}>
          {q.text}
        </button>
      ))}
    </>
  );
}

/** What stays in the box once `sent` is posted: nothing, or what was typed after it while the post was in flight. */
function afterPosting(current: string, sent: string): string {
  return current.startsWith(sent) ? current.slice(sent.length).trimStart() : current;
}
