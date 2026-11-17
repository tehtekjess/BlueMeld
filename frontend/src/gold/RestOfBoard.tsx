import type { ReactElement } from "react";
import { useLabels } from "@shared/auth";
import { CardView } from "@shared/board/CardView";
import type { Card } from "@shared/types";
import { type BoardMaps, eventOf, replyTargetOf } from "./data";
import { TextWithheld } from "./TextWithheld";

export interface RestOfBoardProps {
  cards: Card[];
  maps: BoardMaps;
  /** The question's card, highlighted in the stream. */
  selectedId: string | null;
  open: boolean;
  onToggle: () => void;
}

/** The whole board's stream behind a toggle, with the question's card highlighted. */
export function RestOfBoard({ cards, maps, selectedId, open, onToggle }: RestOfBoardProps): ReactElement {
  const labels = useLabels();
  return (
    <section className="gd-boardctx">
      <button className="btn btn-ghost btn-sm" onClick={onToggle} aria-expanded={open}>
        {open ? "Hide" : "Show"} the rest of the board ({cards.length} cards)
      </button>
      {open && (
        <div className="gd-stream">
          {cards.map((c) => (
            <CardView
              key={c.id}
              card={c}
              labels={labels}
              event={eventOf(c, maps)}
              chipsDisabled
              selected={c.id === selectedId}
              replyTo={replyTargetOf(c, maps)}
              footer={c.text_withheld ? <TextWithheld /> : undefined}
            />
          ))}
        </div>
      )}
    </section>
  );
}
