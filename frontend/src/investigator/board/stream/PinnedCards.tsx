// The pinned cards, listed above the stream.
import type { ReactElement } from "react";
import { Pin } from "lucide-react";
import type { Card } from "@shared/types";

/** The start of a pinned card's text shown in the list. */
const PREVIEW_CHARS = 140;

export function PinnedCards({
  cards,
  onPick,
}: {
  cards: readonly Card[];
  onPick: (id: string) => void;
}): ReactElement | null {
  if (!cards.length) return null;
  return (
    <div className="stream-pinned">
      <div className="section-title">
        <Pin size={11} /> Pinned
      </div>
      {cards.map((c) => (
        <button key={c.id} className="pinned-item" onClick={() => onPick(c.id)}>
          <b>{c.author_name}</b>{" "}
          <span className="ellipsis">{c.body.slice(0, PREVIEW_CHARS) || c.evidence?.filename}</span>
        </button>
      ))}
    </div>
  );
}
