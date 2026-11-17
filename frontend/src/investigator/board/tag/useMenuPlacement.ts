// Where the tag menu goes: next to the selection, below it when the menu fits, else on the
// roomier side, and the side never changes. Below, the top is pinned and the menu grows down.
// Above, the box is fixed once the COP lookup settles and the list scrolls, so opening subtypes
// doesn't push rows up under the pointer. (A typed value grows its menu up from the selection,
// like a suggestion list.)
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import type { TagRect } from "../ctx";

/** The menu's geometry, in CSS pixels. */
const PLACE = Object.freeze({
  /** The menu is at most this share of the viewport's height, and at most `maxHeight` tall. Both
   * match the `max-height` that `menuStyle` sets. */
  maxViewportShare: 0.72,
  maxHeight: 540,
  /** Between the selection and the menu. */
  gap: 6,
  /** Kept clear at the viewport's edges. */
  margin: 8,
});
/** Where the menu is measured before it is placed. */
const OFFSCREEN_PX = -9999;

type Side = "below" | "above";

export interface MenuPos {
  left: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
}

interface Measure {
  rect: TagRect;
  /** A typed value (the menu asks for it): it grows up from the selection. */
  free: boolean;
  menuWidth: number;
  /** The menu's height with its whole list showing. */
  naturalHeight: number;
  vw: number;
  vh: number;
}

function place(m: Measure, fixedSide: Side | null): { side: Side; pos: MenuPos } {
  const cap = Math.min(m.vh * PLACE.maxViewportShare, PLACE.maxHeight);
  const natural = Math.min(cap, m.naturalHeight);
  const below = m.vh - m.rect.bottom - PLACE.gap - PLACE.margin;
  const above = m.rect.top - PLACE.gap - PLACE.margin;
  const side = fixedSide ?? (below >= (m.free ? cap : natural) || below >= above ? "below" : "above");
  const left = Math.max(PLACE.margin, Math.min(m.rect.left, m.vw - m.menuWidth - PLACE.margin));
  if (side === "below") return { side, pos: { left, top: m.rect.bottom + PLACE.gap, maxHeight: below } };
  if (m.free) return { side, pos: { left, bottom: m.vh - m.rect.top + PLACE.gap, maxHeight: above } };
  const height = Math.min(natural, above);
  return { side, pos: { left, top: m.rect.top - PLACE.gap - height, maxHeight: height } };
}

function measure(el: HTMLElement, rect: TagRect, free: boolean): Measure {
  const list = el.querySelector<HTMLElement>(".tm-list");
  const overflow = list ? list.scrollHeight - list.clientHeight : 0;
  return {
    rect,
    free,
    menuWidth: el.offsetWidth,
    naturalHeight: el.offsetHeight + overflow,
    vw: window.innerWidth,
    vh: window.innerHeight,
  };
}

/** The menu's style: placed, or off screen until it has been measured. */
export function menuStyle(pos: MenuPos | null): CSSProperties {
  if (!pos) return { left: OFFSCREEN_PX, top: OFFSCREEN_PX };
  return { left: pos.left, top: pos.top, bottom: pos.bottom, maxHeight: `min(${pos.maxHeight}px, 72vh, 540px)` };
}

/** The menu's position; it is placed again when the COP lookup settles (`fetching` turns false). */
export function useMenuPlacement(
  menu: RefObject<HTMLElement | null>,
  { rect, free, fetching }: { rect: TagRect; free: boolean; fetching: boolean },
): MenuPos | null {
  const side = useRef<Side | null>(null);
  const [pos, setPos] = useState<MenuPos | null>(null);
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (!fetching) setSettled(true);
  }, [fetching]);
  useLayoutEffect(() => {
    const el = menu.current;
    if (!el) return;
    const placed = place(measure(el, rect, free), side.current);
    side.current = placed.side;
    setPos(placed.pos);
  }, [menu, rect, free, settled]);
  return pos;
}
