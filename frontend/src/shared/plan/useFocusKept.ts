// Keeping the focus when the control that has it goes away: a decision that takes its own buttons with it, a row that
// moves to another part of the list, or a dialog whose opener is gone when it closes.
import { useCallback, useEffect, useRef, type FocusEvent, type RefObject } from "react";

/** The attribute that marks, by a lasting id, a part of the list that can take the focus back: a hypothesis, and each
 * question in it. */
const KEEPS = "data-keeps-focus";

interface Had {
  control: HTMLElement;
  /** Its name, where it isn't in its words: a button that shows an icon. */
  name: string | null;
  /** The marked parts of the list it was in, the closest first. */
  parts: readonly string[];
}

/** The ids of the marked parts `el` is in, the closest first. */
function partsAround(el: Element): string[] {
  const out: string[] = [];
  for (let p = el.closest(`[${KEEPS}]`); p; p = p.parentElement?.closest(`[${KEEPS}]`) ?? null)
    out.push(p.getAttribute(KEEPS) ?? "");
  return out;
}

function partOf(id: string | undefined): Element | null {
  return id === undefined ? null : document.querySelector(`[${KEEPS}="${CSS.escape(id)}"]`);
}

/** The same control, in a row drawn again somewhere else. */
function sameControl({ name, parts }: Had): HTMLElement | null {
  if (name === null) return null;
  return partOf(parts[0])?.querySelector<HTMLElement>(`[aria-label="${CSS.escape(name)}"]`) ?? null;
}

/** The place a lost focus goes otherwise: the heading of the closest part it was in that is still there, else the
 * list's own. */
function placeFor({ parts }: Had, fallback: HTMLElement | null): HTMLElement | null {
  const part = parts.map(partOf).find((p) => p !== null);
  return part?.querySelector<HTMLElement>("[tabindex='-1']") ?? fallback;
}

/** Give the result to the list as its `onFocus`. When the control in it that had the focus last is gone and nothing
 * else has the focus, it goes to the same control of a row that was drawn again elsewhere (a question moved to another
 * priority); or to the heading of the question it was on, the hypothesis that was under, or `fallback`, the page
 * staying where it is. */
export function useFocusKept(fallback: RefObject<HTMLElement | null>): (e: FocusEvent<HTMLElement>) => void {
  const had = useRef<Had | null>(null);
  useEffect(() => {
    const last = had.current;
    if (!last || last.control.isConnected || document.activeElement !== document.body) return;
    had.current = null;
    const same = sameControl(last);
    if (same) same.focus();
    else placeFor(last, fallback.current)?.focus({ preventScroll: true });
  });
  return useCallback((e) => {
    had.current = { control: e.target, name: e.target.getAttribute("aria-label"), parts: partsAround(e.target) };
  }, []);
}
