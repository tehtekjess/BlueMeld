// The small kind tag in a card's header: excerpt, screenshot, query · Splunk, check · Splunk, rewrite draft, ….
import type { ReactElement, ReactNode } from "react";
import {
  CalendarClock,
  Crosshair,
  Database,
  FileText,
  Image as ImageIcon,
  Lightbulb,
  MessageSquare,
  SearchX,
  Sparkles,
  Wrench,
} from "lucide-react";
import type { Card } from "../types";
import { metaString } from "./cardMeta";

type Tag = [icon: ReactNode, label: string];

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

/** Each kind's tag; kinds not listed (a note, a system line) have none. */
const KIND_TAGS: Readonly<Record<string, (card: Card) => Tag | undefined>> = {
  excerpt: () => [<FileText size={11} key="i" />, "excerpt"],
  image: () => [<ImageIcon size={11} key="i" />, "screenshot"],
  file: () => [<FileText size={11} key="i" />, "file"],
  event: () => [<CalendarClock size={11} key="i" />, "event"],
  hypothesis: () => [<Lightbulb size={11} key="i" />, "hypothesis"],
  coach: (card) => [<Sparkles size={11} key="i" />, coachLabel(card)],
  gold: () => [<Wrench size={11} key="i" />, "reply"],
  query: (card) => [<Database size={11} key="i" />, searchLabel(card)],
  check: (card) => [<SearchX size={11} key="i" />, searchLabel(card)],
  management: (card) => [<MessageSquare size={11} key="i" />, card.meta.suggestion ? "suggestion" : "comment"],
  intel: (card) => (card.ttp_report_id ? [<Crosshair size={11} key="i" />, "on report"] : undefined),
};

export function KindTag({ card }: { card: Card }): ReactElement | null {
  const tag = KIND_TAGS[card.kind]?.(card);
  if (!tag) return null;
  return (
    <span className="kind-tag">
      {tag[0]} {tag[1]}
    </span>
  );
}
