// Opening the tag menu: on a selection (I, Alt+T, the floating pill), on a chip, or on a value box.
import { useEffect, useState, type RefObject } from "react";
import { hasSpan } from "@shared/board/chips";
import { toast } from "@shared/toast";
import type { Card, Chip } from "@shared/types";
import type { TagRect, TagRequest } from "../ctx";
import { fromField, fromWindowSelection, textBefore } from "../tag/selection";

/** Where the menu opens with nothing selected: near the stream's bottom-left corner or, without
 * the stream, centred a third of the way down the window. */
const FREE_MENU = Object.freeze({
  streamInsetPx: 24,
  streamRisePx: 120,
  menuHalfWidthPx: 170,
  /** The window's centre: its width over this. */
  centreDivisor: 2,
  /** A third of the way down: the window's height over this. */
  heightDivisor: 3,
});
/** Input types whose selection can be tagged (a plain text box). */
const TEXT_INPUT_TYPES: readonly string[] = ["text", "search", ""];

export interface Tagging {
  /** What the open tag menu is on; null when it is closed. */
  tagReq: TagRequest | null;
  openTag: (req: TagRequest) => void;
  closeTag: () => void;
  /** I, Alt+T and the pill: the selection in a text field, else on the page, else a value box. */
  tagSelection: () => void;
  /** A click on a highlighted value in a card. */
  tagChip: (card: Card, chip: Chip, anchor: HTMLElement) => void;
  /** A value box next to `el` (the Observables tab's Add). */
  tagValueAt: (el: HTMLElement) => void;
}

function rectOf(el: Element): TagRect {
  const r = el.getBoundingClientRect();
  return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
}

function freeRect(stream: HTMLElement | null): TagRect {
  const r = stream?.getBoundingClientRect();
  const left = r
    ? r.left + FREE_MENU.streamInsetPx
    : window.innerWidth / FREE_MENU.centreDivisor - FREE_MENU.menuHalfWidthPx;
  const top = r ? r.bottom - FREE_MENU.streamRisePx : window.innerHeight / FREE_MENU.heightDivisor;
  return { left, right: left, top, bottom: top };
}

/** The focused text field whose selection can be tagged, if any. */
function focusedTextField(): HTMLTextAreaElement | HTMLInputElement | null {
  const el = document.activeElement;
  if (el instanceof HTMLTextAreaElement) return el;
  if (el instanceof HTMLInputElement && TEXT_INPUT_TYPES.includes(el.type)) return el;
  return null;
}

/** The tag request for a chip: its span in the card when the card's text still holds it, or the value alone when only
 * the card's event names it. */
function chipRequest(card: Card, chip: Chip, anchor: HTMLElement): TagRequest {
  if (!hasSpan(chip)) return { text: chip.value, rect: rectOf(anchor), chip };
  const text = card.body.slice(chip.start, chip.end);
  const inBody = chip.start <= card.body.length;
  return {
    text: text && chip.end <= card.body.length ? text : chip.value,
    rect: rectOf(anchor),
    cardId: card.id,
    start: chip.start,
    end: chip.end,
    before: inBody ? textBefore(card.body, chip.start) : "",
    chip,
  };
}

/** The tag menu's state on the board `invId`. Only the team may tag while the board is open
 * (`canTag`); others get a toast saying so. */
export function useTagging({
  invId,
  canTag,
  cardsById,
  streamRef,
}: {
  invId: string;
  canTag: boolean;
  cardsById: Map<string, Card>;
  streamRef: RefObject<HTMLElement | null>;
}): Tagging {
  const [tagReq, setTagReq] = useState<TagRequest | null>(null);
  useEffect(() => {
    setTagReq(null);
  }, [invId]);

  const openTag = (req: TagRequest): void => {
    if (!canTag) {
      toast("Tagging is for the team while the board is open");
      return;
    }
    setTagReq(req);
  };
  const tagSelection = (): void => {
    const field = focusedTextField();
    const inField = field ? fromField(field) : null;
    if (inField) {
      openTag(inField);
      return;
    }
    openTag(fromWindowSelection(cardsById) ?? { text: "", free: true, rect: freeRect(streamRef.current) });
  };
  return {
    tagReq,
    openTag,
    closeTag: () => setTagReq(null),
    tagSelection,
    tagChip: (card, chip, anchor) => openTag(chipRequest(card, chip, anchor)),
    tagValueAt: (el) => openTag({ text: "", free: true, rect: rectOf(el) }),
  };
}
