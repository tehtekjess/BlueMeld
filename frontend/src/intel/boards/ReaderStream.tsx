import type { ReactElement } from "react";
import { useLabels } from "@shared/auth";
import { toast } from "@shared/toast";
import type { BoardHeader, Card, TTPReportRow } from "@shared/types";
import { CardStream } from "../common/stream/CardStream";
import { NoteComposer } from "../common/stream/NoteComposer";
import { postIntelNote } from "./data";

interface ReaderStreamProps {
  invId: string;
  h: BoardHeader;
  ttps: TTPReportRow[];
  /** Intel may post (the board is neither closed nor merged). */
  postable: boolean;
  /** The card the note replies to. */
  replyTo: Card | null;
  onReplyTo: (card: Card | null) => void;
  /** The TTP report the note is anchored to; "" for none. */
  anchor: string;
  onAnchor: (ttpId: string) => void;
  /** Called after a note is posted. */
  onPosted: () => void;
}

/** The board's card stream, and the Intel note composer while the board takes notes. */
export function ReaderStream({
  invId,
  h,
  ttps,
  postable,
  replyTo,
  onReplyTo,
  anchor,
  onAnchor,
  onPosted,
}: ReaderStreamProps): ReactElement {
  const labels = useLabels();
  const post = async (text: string) => {
    await postIntelNote(invId, { body: text, reply_to_id: replyTo?.id || null, ttp_report_id: anchor || null });
    onReplyTo(null);
    onPosted();
    toast(`Posted to the board as ${labels.intel_cell}`);
  };
  return (
    <section className="reader-stream" aria-label="Stream">
      {h.hypothesis && (
        <div className="reader-hyp small">
          <span className="label">Hypothesis</span> {h.hypothesis.text}
        </div>
      )}
      <CardStream invId={invId} onReply={postable ? onReplyTo : undefined} />
      {postable && (
        <NoteComposer
          placeholder={`Post a note as ${labels.intel_cell}: a question, a pivot, context`}
          replyTo={replyTo}
          onClearReply={() => onReplyTo(null)}
          extra={ttps.length > 0 ? <AnchorSelect ttps={ttps} value={anchor} onChange={onAnchor} /> : undefined}
          onPost={post}
        />
      )}
    </section>
  );
}

interface AnchorSelectProps {
  ttps: TTPReportRow[];
  value: string;
  onChange: (ttpId: string) => void;
}

/** Anchor the note to one of the board's TTP reports, or to none. */
function AnchorSelect({ ttps, value, onChange }: AnchorSelectProps): ReactElement {
  return (
    <select
      className="select"
      style={{ width: 170 }}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      aria-label="Anchor to a TTP report"
    >
      <option value="">Not on a report</option>
      {ttps.map((t) => (
        <option key={t.id} value={t.id}>
          On {t.key}
        </option>
      ))}
    </select>
  );
}
