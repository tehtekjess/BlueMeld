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

/** What takes the focus for a part of the list: its heading, or a link marked so. */
const TAKES_FOCUS = "[tabindex='-1'], [data-takes-focus]";

/** The place a lost focus goes otherwise: the heading of the closest part it was in that is still there, else the
 * list's own. */
function placeFor({ parts }: Had, fallback: HTMLElement | null): HTMLElement | null {
  const part = parts.map(partOf).find((p) => p !== null);
  return part?.querySelector<HTMLElement>(TAKES_FOCUS) ?? fallback;
}

/** Give the focus to a row of the list, by its id, where the reader sees it. Nothing happens when it isn't there. */
export function focusRow(id: string): void {
  const words = partOf(id)?.querySelector<HTMLElement>(TAKES_FOCUS);
  words?.focus({ preventScroll: true });
  words?.scrollIntoView({ block: "center" });
}

interface FocusKept {
  onFocus: (e: FocusEvent<HTMLElement>) => void;
  onBlur: (e: FocusEvent<HTMLElement>) => void;
}

/** Spread the result on the list. When the control in it that had the focus last is gone and nothing else has the
 * focus, it goes to the same control of a row that was drawn again elsewhere (a question moved to another priority);
 * or to the heading of the question it was on, the hypothesis that was under, or `fallback`, the page staying where it
 * is. Someone who took the focus off the list, by pressing an empty part of the page, has let it go. */
export function useFocusKept(fallback: RefObject<HTMLElement | null>): FocusKept {
  const had = useRef<Had | null>(null);
  useEffect(() => {
    const last = had.current;
    if (!last || last.control.isConnected || document.activeElement !== document.body) return;
    had.current = null;
    const same = sameControl(last);
    if (same) same.focus();
    else placeFor(last, fallback.current)?.focus({ preventScroll: true });
  });
  const onFocus = useCallback((e: FocusEvent<HTMLElement>) => {
    had.current = { control: e.target, name: e.target.getAttribute("aria-label"), parts: partsAround(e.target) };
  }, []);
  const onBlur = useCallback((e: FocusEvent<HTMLElement>) => {
    // a control that is going away, or a window that isn't in front any more, leaves the focus where it was
    const letGo = e.relatedTarget === null && e.target.isConnected && document.activeElement !== e.target;
    if (letGo) had.current = null;
  }, []);
  return { onFocus, onBlur };
}
