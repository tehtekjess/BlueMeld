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
import type { Card, CardKind } from "../types";
import { kindLabel } from "./cardKind";

/** The icon of each kind that has a tag (cardKind.ts). */
const KIND_ICONS: Readonly<Partial<Record<CardKind, ReactNode>>> = {
  excerpt: <FileText size={11} />,
  image: <ImageIcon size={11} />,
  file: <FileText size={11} />,
  event: <CalendarClock size={11} />,
  hypothesis: <Lightbulb size={11} />,
  coach: <Sparkles size={11} />,
  gold: <Wrench size={11} />,
  query: <Database size={11} />,
  check: <SearchX size={11} />,
  management: <MessageSquare size={11} />,
  intel: <Crosshair size={11} />,
};

export function KindTag({ card }: { card: Card }): ReactElement | null {
  const label = kindLabel(card);
  if (label === undefined) return null;
  return (
    <span className="kind-tag">
      {KIND_ICONS[card.kind]} {label}
    </span>
  );
}
