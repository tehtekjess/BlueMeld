// The cards of an investigation that the result of a query can cite, apart from any screen (SPEC 2.21).
import { kindLabel } from "../board/cardKind";
import { ago } from "../format";
import type { Card, CardKind } from "../types";
import type { ChecklistItem } from "../ui/FilterChecklist";

/** The cards that say nothing the team found: the coach's, and the lines that record what happened to the board. */
const NOT_OFFERED: ReadonlySet<CardKind> = new Set<CardKind>(["coach", "system"]);

/** How much of a card's words a line shows. */
const WORDS_CHARS = 140;

/** A card in a few words: what its evidence is said to be, or the start of its text, or its file's name. */
export function cardWords({ body, evidence }: Pick<Card, "body" | "evidence">): string {
  const said = [evidence?.caption, body, evidence?.filename].find((words) => words?.trim());
  const line = (said ?? "No text").trim().replaceAll(/\s+/g, " ");
  return line.length > WORDS_CHARS ? `${line.slice(0, WORDS_CHARS).trimEnd()}…` : line;
}

/** "Excerpt · Lee Park · 3h ago": what a card is, and who posted it when. */
function cardHint(card: Card): string {
  const kind = kindLabel(card) ?? "note";
  return [`${kind.charAt(0).toUpperCase()}${kind.slice(1)}`, card.author_name, ago(card.created_at)]
    .filter(Boolean)
    .join(" · ");
}

/** The cards to choose from, as a list to tick: the newest first. */
export function cardChoices(cards: readonly Card[]): ChecklistItem[] {
  return cards
    .filter((c) => !NOT_OFFERED.has(c.kind))
    .map((c) => ({ id: c.id, label: cardWords(c), hint: cardHint(c) }))
    .reverse();
}
