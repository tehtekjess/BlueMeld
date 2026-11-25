// Which items fit on a strip, the rest going into a More menu at its end: the kit's Tabs and the top navigation.
import { useLayoutEffect, useState, type RefObject } from "react";

export interface TabRoom {
  /** Each tab's width, in order. */
  widths: readonly number[];
  /** The strip's width. */
  room: number;
  /** The More button's width. */
  more: number;
  /** The space between two tabs. */
  gap: number;
  /** The open tab's index, which always stays on the strip; -1 for none. */
  active: number;
}

function widthOf(widths: readonly number[], shown: readonly number[], gap: number): number {
  return shown.reduce((sum, i) => sum + (widths[i] ?? 0), 0) + gap * Math.max(shown.length - 1, 0);
}

/** The tabs that stay on the strip, by index in their order: all of them when they fit; otherwise as many as fit
 * in order beside the More button, with the open tab taking the last place when it would not be among them. */
export function fitTabs({ widths, room, more, gap, active }: TabRoom): number[] {
  const all = widths.map((_, i) => i);
  if (widthOf(widths, all, gap) <= room) return all;
  const roomForTabs = room - more - gap;
  const shown: number[] = [];
  for (const i of all) {
    if (widthOf(widths, [...shown, i], gap) > roomForTabs) break;
    shown.push(i);
  }
  if (active < 0 || active >= widths.length || shown.includes(active)) return shown;
  while (shown.length > 0 && widthOf(widths, [...shown, active], gap) > roomForTabs) shown.pop();
  return [...shown, active];
}

/** A strip's width, each item's, the More button's and the space between items, from a hidden copy of them. */
export interface Measures {
  room: number;
  widths: number[];
  more: number;
  gap: number;
}

function measure(wrap: HTMLElement, ruler: HTMLElement): Measures {
  const items = Array.from(ruler.children, (el) => (el as HTMLElement).offsetWidth);
  const more = items.pop() ?? 0;
  return { room: wrap.clientWidth, widths: items, more, gap: parseFloat(getComputedStyle(ruler).columnGap) || 0 };
}

/** The measures, taken again when the strip's width changes or its items do (a count can widen one). None where the
 * browser can't watch sizes or the strip has no width yet, and then every item shows. The ruler holds a hidden copy of
 * every item, then the More button last. */
export function useFitMeasures(
  wrap: RefObject<HTMLElement | null>,
  ruler: RefObject<HTMLElement | null>,
  key: string,
): Measures | null {
  const [m, setM] = useState<Measures | null>(null);
  useLayoutEffect(() => {
    const w = wrap.current;
    const r = ruler.current;
    if (!w || !r || typeof ResizeObserver === "undefined") return;
    const update = (): void => {
      const next = measure(w, r);
      // a strip with no width isn't laid out yet, or is hidden: nothing is folded away until it has one
      const found = next.room > 0 ? next : null;
      setM((prev) => (JSON.stringify(prev) === JSON.stringify(found) ? prev : found));
    };
    update();
    const watch = new ResizeObserver(update);
    watch.observe(w);
    return () => watch.disconnect();
  }, [wrap, ruler, key]);
  return m;
}
