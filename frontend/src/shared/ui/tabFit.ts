// Which tabs fit on a strip, the rest going into a More menu at its end.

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
