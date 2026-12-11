// What a board's card is, in a word: "excerpt", "query · Splunk", "comment".
import type { Card, CardKind } from "../types";
import { metaString } from "./cardMeta";

function coachLabel(card: Card): string {
  if (card.meta.type === "rewrite") return "rewrite draft";
  if (card.meta.offline) return "question bank";
  return `${metaString(card.meta, "mode") || ""} mode`;
}

/** A query's or a check's kind, with the platform it searched: "query · Splunk". */
function searchLabel(card: Card): string {
  const platform = metaString(card.meta, "platform");
  return platform ? `${card.kind} · ${platform}` : card.kind;
}

/** Each kind's word; kinds not listed (a note, a system line) have none. */
const LABELS: Readonly<Partial<Record<CardKind, (card: Card) => string | undefined>>> = {
  excerpt: () => "excerpt",
  image: () => "screenshot",
  file: () => "file",
  event: () => "event",
  hypothesis: () => "hypothesis",
  coach: coachLabel,
  gold: () => "reply",
  query: searchLabel,
  check: searchLabel,
  management: (card) => (card.meta.suggestion ? "suggestion" : "comment"),
  intel: (card) => (card.ttp_report_id ? "on report" : undefined),
};

/** What a card is, where its header says so; undefined for a note, which says nothing. */
export function kindLabel(card: Card): string | undefined {
  return LABELS[card.kind]?.(card);
}
