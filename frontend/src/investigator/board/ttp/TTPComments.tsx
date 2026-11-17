// A TTP report's discussion: the board cards anchored to it.
import { useRef, useState, type ReactElement } from "react";
import { api } from "@shared/api";
import { CardView } from "@shared/board/CardView";
import { AutoTextarea } from "@shared/ui/AutoTextarea";
import { Button } from "@shared/ui/Button";
import { QueryView } from "@shared/ui/QueryView";
import { useSubmit } from "@shared/ui/useSubmit";
import type { Card, TTPReport } from "@shared/types";
import { useCards } from "../../data";
import { useBoardCtx } from "../ctx";

/** A new comment: a note card carrying the report's id. Ctrl+Enter and the button post it once. */
function CommentBox({ t }: { t: TTPReport }): ReactElement {
  const b = useBoardCtx();
  const [text, setText] = useState("");
  // the box as typed now: the comment sent leaves it only if nothing new was typed while it was posted
  const typed = useRef(text);
  typed.current = text;
  const { submit: send, busy } = useSubmit(
    async () => {
      const sent = text;
      await api.post(`/investigations/${b.invId}/cards`, { body: sent, kind: "note", ttp_report_id: t.id });
      if (typed.current === sent) setText("");
      void b.changed();
    },
    { ready: !!text.trim() },
  );
  return (
    <div className="col" style={{ gap: 6, marginTop: 6 }}>
      <AutoTextarea
        minRows={2}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={`Comment on ${t.key}… (Ctrl+Enter to post)`}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void send();
        }}
      />
      <div className="row">
        <span className="spacer" />
        <Button size="sm" variant="primary" busy={busy} disabled={!text.trim()} onClick={send}>
          Comment
        </Button>
      </div>
    </div>
  );
}

/** The cards of the discussion, or what would fill it. */
function Thread({ thread }: { thread: readonly Card[] }): ReactElement {
  const b = useBoardCtx();
  return (
    <div className="col" style={{ gap: 6 }}>
      {thread.map((c) => (
        <div key={c.id} className="thread-card" onClick={() => b.focusCard(c.id)} title="Show on the board">
          <CardView card={c} labels={b.labels} />
        </div>
      ))}
      {!thread.length && (
        <div className="muted small">
          Notes here stay with the report; the {b.labels.intel_cell || "Intel cell"} and{" "}
          {b.labels.management || "Management"} comment here too.
        </div>
      )}
    </div>
  );
}

/** Board cards anchored to this report: the team's notes, the Intel cell's and Management's
 * comments. A new comment is a board card carrying the report id. */
export function TTPComments({ t }: { t: TTPReport }): ReactElement {
  const b = useBoardCtx();
  const cards = useCards(b.invId);
  const thread = cards.data?.filter((c) => c.ttp_report_id === t.id);
  return (
    <section className="tf-sec">
      <div className="tf-label">Discussion {thread && <span className="badge">{thread.length}</span>}</div>
      <QueryView query={cards} errorTitle="Could not load the discussion" loadingLabel="Loading the discussion…">
        {() => <Thread thread={thread ?? []} />}
      </QueryView>
      {b.perms.can_post && <CommentBox t={t} />}
    </section>
  );
}
