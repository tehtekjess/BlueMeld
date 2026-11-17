// A press outside a popover closes it: the one listener every menu, panel and tooltip shares.
import { useEffect, useRef, type RefObject } from "react";

/** An element a press may land in without counting as outside: a ref, or an element a caller holds. */
export type PressArea = RefObject<HTMLElement | null> | HTMLElement;

export interface OutsidePressOptions {
  /** Listen only while true, such as while a menu is open. Default true. */
  active?: boolean;
  /** The event that counts as a press. "mousedown" (the default) also comes after a tap; "pointerdown" comes
   * at once for a touch, for a tooltip that a tap opens. */
  event?: "mousedown" | "pointerdown";
}

function elementOf(area: PressArea): HTMLElement | null {
  return "current" in area ? area.current : area;
}

/**
 * Call `onPress` when a press lands outside every one of `areas` (a popover, and the trigger that opens it).
 * Nothing happens while none of them is on the page. The latest `areas` and `onPress` are used, so a caller
 * may pass new ones on each render without listening again.
 */
export function useOutsidePress(
  areas: readonly PressArea[],
  onPress: () => void,
  { active = true, event = "mousedown" }: OutsidePressOptions = {},
): void {
  const latest = useRef({ areas, onPress });
  latest.current = { areas, onPress };
  useEffect(() => {
    if (!active) return;
    const onDown = (e: Event): void => {
      const target = e.target instanceof Node ? e.target : null;
      const shown = latest.current.areas.map(elementOf).filter((el) => el !== null);
      if (shown.length && !shown.some((el) => el.contains(target))) latest.current.onPress();
    };
    document.addEventListener(event, onDown);
    return () => document.removeEventListener(event, onDown);
  }, [active, event]);
}
