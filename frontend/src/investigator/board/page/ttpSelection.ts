// The events and cards picked for "Report as TTP" (X, Ctrl+click, the Events tab's checkboxes).
import { useEffect, useState } from "react";
import { api } from "@shared/api";
import type { Card } from "@shared/types";

export interface Selection {
  events: string[];
  cards: string[];
}

const NOTHING: Selection = { events: [], cards: [] };
/** Cards a TTP report can't cite: an event card stands for its event instead. */
const NOT_CITABLE: readonly string[] = ["event", "system", "management", "coach"];

export interface TtpSelection {
  sel: Selection;
  toggle: (key: keyof Selection, id: string) => void;
  clear: () => void;
}

/** The picked events and cards on the board `invId` (cleared when the board changes). */
export function useTtpSelection(invId: string): TtpSelection {
  const [sel, setSel] = useState<Selection>(NOTHING);
  useEffect(() => {
    setSel(NOTHING);
  }, [invId]);
  const toggle = (key: keyof Selection, id: string): void =>
    setSel((s) => ({ ...s, [key]: s[key].includes(id) ? s[key].filter((x) => x !== id) : [...s[key], id] }));
  return { sel, toggle, clear: () => setSel(NOTHING) };
}

/** The cards a report starts from: the picked ones, or else the card under the cursor. */
function startingCards(sel: Selection, selectedCard: Card | null): string[] {
  if (sel.cards.length || sel.events.length) return sel.cards;
  return selectedCard ? [selectedCard.id] : [];
}

/** What "Report as TTP" creates the report from: the picked events, the events behind picked
 * event cards, and the picked cards a report can cite. */
export function ttpSeed(
  sel: Selection,
  selectedCard: Card | null,
  cardsById: Map<string, Card>,
): { eventIds: string[]; cardIds: string[] } {
  const cards = startingCards(sel, selectedCard);
  const eventIds = [...sel.events];
  for (const id of cards) {
    const c = cardsById.get(id);
    if (c?.kind === "event" && c.event_id && !eventIds.includes(c.event_id)) eventIds.push(c.event_id);
  }
  const cardIds = cards.filter((id) => {
    const c = cardsById.get(id);
    return c && !NOT_CITABLE.includes(c.kind);
  });
  return { eventIds, cardIds };
}

/** Cite one picked card in a TTP report: an event card's event, or a card's evidence. */
async function citeCard(ttpId: string, c: Card | undefined): Promise<void> {
  if (c?.kind === "event" && c.event_id) await api.post(`/ttp-reports/${ttpId}/events`, { id: c.event_id });
  else if (c?.evidence && !c.evidence.tombstoned)
    await api.post(`/ttp-reports/${ttpId}/evidence`, { id: c.evidence.id });
}

/** Add the picked events and cards to the TTP report `ttpId`, one at a time, in order. */
export async function addToReport(ttpId: string, sel: Selection, cardsById: Map<string, Card>): Promise<void> {
  for (const id of sel.events) await api.post(`/ttp-reports/${ttpId}/events`, { id });
  for (const id of sel.cards) await citeCard(ttpId, cardsById.get(id));
}
