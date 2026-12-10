// Keeping the focus when the control that has it goes away: a decision that takes its own buttons with it, or a dialog
// whose opener is gone when it closes.
import { useCallback, useEffect, useRef, type FocusEvent, type RefObject } from "react";

/** The attribute that marks, by a lasting id, a part of the list that can take the focus back. */
const KEEPS = "data-keeps-focus";

interface Had {
  control: HTMLElement;
  /** The marked part of the list it was in, if it was in one. */
  part: string | undefined;
}

/** The place a lost focus goes: the heading of the part it was in, if that is still there, else the list's own. */
function placeFor(had: Had, fallback: HTMLElement | null): HTMLElement | null {
  const part = had.part === undefined ? null : document.querySelector(`[${KEEPS}="${CSS.escape(had.part)}"]`);
  return part?.querySelector<HTMLElement>("[tabindex='-1']") ?? fallback;
}

/** Give the result to the list as its `onFocus`. When the control in it that had the focus last is gone and nothing
 * else has the focus, it goes to the heading of the hypothesis it was on, or to `fallback`; the page doesn't scroll. */
export function useFocusKept(fallback: RefObject<HTMLElement | null>): (e: FocusEvent<HTMLElement>) => void {
  const had = useRef<Had | null>(null);
  useEffect(() => {
    const last = had.current;
    if (!last || last.control.isConnected || document.activeElement !== document.body) return;
    had.current = null;
    placeFor(last, fallback.current)?.focus({ preventScroll: true });
  });
  return useCallback((e) => {
    const part = e.target.closest(`[${KEEPS}]`)?.getAttribute(KEEPS) ?? undefined;
    had.current = { control: e.target, part };
  }, []);
}
