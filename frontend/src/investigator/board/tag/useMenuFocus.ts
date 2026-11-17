// The tag menu's focus: it takes the keyboard when it opens and when a side panel closes, keeps
// the highlighted row in view, and closes on a press outside it or a resize.
import { useEffect, useRef, type RefObject } from "react";
import { useOutsidePress } from "@shared/ui/useOutsidePress";
import type { Sub } from "./model";

export interface MenuFocusOptions {
  /** The menu asks for a value: its input has the focus instead. */
  free: boolean;
  sub: Sub;
  onClose: () => void;
}

export function useMenuFocus(menu: RefObject<HTMLElement | null>, { free, sub, onClose }: MenuFocusOptions): void {
  // the latest onClose, without re-running the effect (the board passes a new one each render)
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useOutsidePress([menu], onClose);

  // focus the menu (or its value box), close on a resize
  useEffect(() => {
    if (!free) menu.current?.focus({ preventScroll: true });
    const onResize = (): void => closeRef.current();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [menu, free]);

  // back from a panel: the keyboard returns to the menu
  const hadSub = useRef(false);
  useEffect(() => {
    if (!sub && hadSub.current && !free) menu.current?.focus({ preventScroll: true });
    hadSub.current = !!sub;
  }, [menu, sub, free]);
}

/** Scroll the highlighted row into view when the highlight moves. */
export function useActiveRowInView(menu: RefObject<HTMLElement | null>, active: number): void {
  useEffect(() => {
    menu.current?.querySelector<HTMLElement>(".tm-row.active")?.scrollIntoView({ block: "nearest" });
  }, [menu, active]);
}
