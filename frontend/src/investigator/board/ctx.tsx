// Board-wide state and actions shared by the stream, the side pane, the tag menu, and the drawers.
import { createContext, useContext } from "react";
import type { CoachRef } from "@shared/board/coachLinks";
import type { BoardHeader, Card, Chip, Labels, Permissions } from "@shared/types";
import { hasTimestamp } from "../data";
import type { EventDraft } from "./forms/eventDraft";

export interface TagRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** What the tag menu was opened on: a selection in a card (with its span), a selection in a
 * text field, a chip, or nothing (the menu asks for a value). */
export interface TagRequest {
  text: string;
  rect: TagRect;
  cardId?: string;
  start?: number;
  end?: number;
  before?: string;
  header?: string;
  chip?: Chip;
  free?: boolean;
  /** Focus returns here when the menu closes (a textarea gets its selection back). */
  restore?: { el: HTMLElement; start?: number | null; end?: number | null } | null;
}

/** The side pane's tabs, in order: the keys 1 to 6 pick them. */
export const TAB_ORDER = ["summary", "events", "ttp", "observables", "systems", "evidence"] as const;
export type SideTab = (typeof TAB_ORDER)[number];

/** Another investigation, as the adjacency actions name it. */
export interface OtherBoard {
  id: string;
  number: number;
  title: string;
}

export interface BoardApi {
  invId: string;
  wsId: string;
  board: BoardHeader;
  perms: Permissions;
  labels: Labels;
  /** Refetch everything the board shows: call it after an edit. It settles once the data has reloaded
   * (or failed to): await it to keep a button busy until the screen shows the edit, so a second click
   * can't repeat it; `void` it otherwise. */
  changed: () => Promise<void>;
  /** The TTP report open in the drawer (`?ttp=`). */
  ttpId: string | null;
  openTtp: (id: string | null) => void;
  openEvent: (draft?: EventDraft) => void;
  openTag: (req: TagRequest) => void;
  focusCard: (id: string) => void;
  setTab: (t: SideTab) => void;
  /** Show something a coach answer opens: a card, event, evidence item, value or TTP report. */
  reveal: (ref: CoachRef) => void;
  /** Events and cards picked for "Report as TTP". */
  selection: { events: string[]; cards: string[] };
  toggleEvent: (id: string) => void;
  toggleCard: (id: string) => void;
  clearSelection: () => void;
  reportAsTtp: () => void;
  suggestEvents: (cardId: string) => void;
  adjacency: {
    /** Go to the other board (optionally with one of its TTP reports open); Alt+← returns. */
    hop: (other: OtherBoard, ttpId?: string) => void;
    peek: (otherId: string) => void;
    /** Link the other board as related; settles once the board has reloaded. */
    link: (otherId: string) => Promise<void>;
    consolidate: (other: OtherBoard) => void;
  };
}

export const BoardContext = createContext<BoardApi | null>(null);

export function useBoardCtx(): BoardApi {
  const c = useContext(BoardContext);
  if (!c) throw new Error("useBoardCtx outside the board");
  return c;
}

/** The team can change the board's structure (events, observables, TTP reports). */
export function canEdit(b: Pick<BoardApi, "perms">): boolean {
  return b.perms.team && b.perms.can_edit;
}

/** What may be done with one card (see `cardRules`). */
export interface CardRules {
  /** The card's … menu. */
  menu: boolean;
  /** X, Ctrl+click, "Select for a TTP report". */
  select: boolean;
  /** T, "Pin" / "Unpin". */
  pin: boolean;
  /** O, "Promote to evidence". */
  promote: boolean;
}

const PROMOTABLE_KINDS: readonly string[] = ["note", "excerpt", "query"];

/** Kinds a TTP report can't be made from: BlueMeld's notices, Management's comments, and checks (which
 * found nothing). */
const UNSELECTABLE_KINDS: readonly string[] = ["system", "management", "check"];

/** What may be done with one card. The card menu, Ctrl+click, and the X, T and O keys all ask
 * this, so a shortcut never does more than the menu offers. */
export function cardRules(b: Pick<BoardApi, "perms">, c: Card): CardRules {
  const menu = b.perms.team && b.perms.can_post && c.kind !== "system";
  return {
    menu,
    select: canEdit(b) && !UNSELECTABLE_KINDS.includes(c.kind),
    pin: menu,
    promote: menu && !c.evidence && PROMOTABLE_KINDS.includes(c.kind) && !!c.body.trim(),
  };
}

/** Card kinds whose text "Make events" reads (a check holds no events: it found nothing). */
const SUGGESTABLE_KINDS: readonly string[] = ["excerpt", "note", "query", "file"];

/** Make events can read this card: one of the kinds it reads, with text to suggest events from. */
export function suggestsEvents(c: Card): boolean {
  return SUGGESTABLE_KINDS.includes(c.kind) && hasEventText(c);
}

/** The card has text to suggest events from: a timestamp in its body, or evidence with readable
 * text (a promoted excerpt, or an uploaded .log, .txt, .csv, .json or .eml file). Tombstoned
 * evidence has none: its text is gone. */
export function hasEventText(c: Card): boolean {
  if (hasTimestamp(c.body)) return true;
  const ev = c.evidence;
  if (!ev || ev.tombstoned || !!c.meta.tombstoned) return false;
  return ev.kind === "text" || !!ev.has_text;
}
