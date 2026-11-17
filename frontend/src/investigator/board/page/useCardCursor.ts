// The card the keyboard is on (J / K, Escape), and scrolling a card into view.
import { useEffect, useMemo, useState } from "react";
import type { Card } from "@shared/types";

export interface CardCursor {
  selected: string | null;
  select: (id: string | null) => void;
  /** The selected card, when it is still on the board. */
  selectedCard: Card | null;
  /** The board's cards by id. */
  cardsById: Map<string, Card>;
  /** J / K: the next (`step` 1) or previous (-1) card, skipping the draft being written. */
  move: (step: number) => void;
  /** Select a card and scroll it into the middle of the stream. */
  focus: (id: string) => void;
  /** How many times a card has been focused: the stream scrolls to the selected card when it changes, so focusing
   * the card that is already selected (a cited card, now off-screen) still brings it into view. */
  focused: number;
}

/** The index `step` away from `i`, kept inside the list; from no selection, the first card going
 * down and the last going up. */
function stepIndex(i: number, step: number, length: number): number {
  if (i >= 0) return Math.max(0, Math.min(length - 1, i + step));
  return step > 0 ? 0 : length - 1;
}

/** The keyboard's card on the board `invId` (cleared when the board changes). */
export function useCardCursor({
  invId,
  cards,
  draftCardId,
}: {
  invId: string;
  cards: readonly Card[];
  draftCardId: string | null;
}): CardCursor {
  const [selected, setSelected] = useState<string | null>(null);
  const [focused, setFocused] = useState(0);
  useEffect(() => {
    setSelected(null);
  }, [invId]);
  const cardsById = useMemo(() => new Map(cards.map((c) => [c.id, c])), [cards]);
  const selectedCard = selected ? (cardsById.get(selected) ?? null) : null;

  const move = (step: number): void => {
    const list = cards.filter((c) => c.id !== draftCardId);
    if (!list.length) return;
    const next =
      list[
        stepIndex(
          list.findIndex((c) => c.id === selected),
          step,
          list.length,
        )
      ];
    if (next) setSelected(next.id);
  };
  const focus = (id: string): void => {
    setSelected(id);
    setFocused((n) => n + 1);
    requestAnimationFrame(() =>
      document.querySelector(`[data-card-id="${id}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" }),
    );
  };
  return { selected, select: setSelected, selectedCard, cardsById, move, focus, focused };
}
