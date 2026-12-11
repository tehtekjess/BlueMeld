import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from "react";
import { cx } from "./cx";
import { useEscapeLayer } from "./escapeLayer";
import { nudgeInto, placeTip } from "./tipPlacement";
import { useOutsidePress } from "./useOutsidePress";

/** What can take the keyboard focus inside a menu's trigger. */
const FOCUSABLE = "a[href], button, input, select, textarea, [tabindex]:not([tabindex='-1'])";

/** Where a menu opens: under its trigger in the page's flow (`anchored`), or `fixed` to the viewport, for a
 * trigger inside a container that would clip it (a table that scrolls sideways, a narrow pane). */
export type MenuPlacement = "anchored" | "fixed";

/** The trigger's control, rendered before the open menu in `wrapper`. */
function triggerControl(wrapper: HTMLElement | null): HTMLElement | null {
  const first = wrapper?.firstElementChild;
  if (!(first instanceof HTMLElement)) return null;
  return first.matches(FOCUSABLE) ? first : first.querySelector<HTMLElement>(FOCUSABLE);
}

interface Anchors {
  /** The element around the trigger and the menu. */
  wrapper: RefObject<HTMLSpanElement | null>;
  menu: RefObject<HTMLDivElement | null>;
}

/** Whether the trigger is no longer where the menu was placed for it (by a pixel or more). */
function movedFrom(was: DOMRect, now: DOMRect | undefined): boolean {
  return !now || Math.abs(now.top - was.top) >= 1 || Math.abs(now.left - was.left) >= 1;
}

/** A fixed menu's top-left corner (viewport px): under its trigger from its left edge, inside the viewport,
 * placed before it paints. A scroll that moves the trigger away from it (anywhere but inside the menu), or a
 * resize, closes it. A scroll that leaves the trigger where it was keeps it open: the browser keeps the page
 * steady that way when something above grows, such as a live update landing while the menu is open. */
function useFixedPlacement(
  active: boolean,
  { wrapper, menu }: Anchors,
  close: () => void,
): { left: number; top: number } {
  const [pos, setPos] = useState({ left: 0, top: 0 });
  useLayoutEffect(() => {
    if (!active) return;
    const anchor = wrapper.current;
    const panel = menu.current;
    const placed = anchor?.getBoundingClientRect();
    if (placed && panel) {
      const viewport = { width: window.innerWidth, height: window.innerHeight };
      setPos(placeTip(placed, panel.getBoundingClientRect(), viewport, "below-start"));
    }
    const onScroll = (e: Event): void => {
      if (e.target instanceof Node && menu.current?.contains(e.target)) return;
      if (!placed || movedFrom(placed, wrapper.current?.getBoundingClientRect())) close();
    };
    // capture: a scroll inside any pane moves the trigger too
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", close);
    };
  }, [active, wrapper, menu, close]);
  return pos;
}

/** How far (px) an open menu under its trigger moves sideways to stay inside the window, found before it paints. */
function useNudge(active: boolean, menu: Anchors["menu"]): number {
  const [nudge, setNudge] = useState(0);
  useLayoutEffect(() => {
    if (!active || !menu.current) return;
    setNudge(nudgeInto(menu.current.getBoundingClientRect(), document.documentElement.clientWidth));
    return () => setNudge(0);
  }, [active, menu]);
  return nudge;
}

/** A dropdown menu anchored to a trigger, moved sideways where it would run off the window. It closes on a press outside it, when the focus goes elsewhere, and on Escape
 * as the topmost escape layer, so that Escape doesn't also reach the drawer, dialog or page under it; Escape pressed on
 * one of its items gives the focus back to the trigger. With `placement="fixed"` it opens fixed to the
 * viewport (`align` is then ignored) and closes on any scroll or resize; it stays next to its trigger in the
 * page, so Tab still goes from the trigger to its items. */
export function Menu({
  trigger,
  children,
  align = "left",
  width,
  placement = "anchored",
}: {
  trigger: (open: () => void, isOpen: boolean) => ReactNode;
  children: (close: () => void) => ReactNode;
  align?: "left" | "right";
  width?: number;
  placement?: MenuPlacement;
}): ReactElement {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const close = useCallback(() => setOpen(false), []);
  const fixed = placement === "fixed";
  useEscapeLayer(() => {
    const fromItem = menuRef.current?.contains(document.activeElement) === true;
    close();
    if (fromItem) triggerControl(ref.current)?.focus();
  }, open);
  useOutsidePress([ref], close, { active: open });
  const closeOnLeave = (e: FocusEvent): void => {
    if (e.relatedTarget instanceof Node && !ref.current?.contains(e.relatedTarget)) close();
  };
  const pos = useFixedPlacement(open && fixed, { wrapper: ref, menu: menuRef }, close);
  const nudge = useNudge(open && !fixed, menuRef);
  const style = fixed
    ? { left: pos.left, top: pos.top, minWidth: width }
    : { top: "calc(100% + 4px)", [align]: align === "left" ? nudge : -nudge, minWidth: width };
  return (
    <span ref={ref} style={{ position: "relative", display: "inline-flex" }} onBlur={closeOnLeave}>
      {trigger(() => setOpen((o) => !o), open)}
      {open && (
        <div ref={menuRef} className={cx("menu", fixed && "menu-fixed")} style={style}>
          {children(close)}
        </div>
      )}
    </span>
  );
}
