// Asking before what someone typed on a page is lost: when they go to another page, close the tab, or put the form away.
import { useCallback, useContext, useEffect, useRef, useState, type ReactElement, type RefObject } from "react";
import { parsePath, UNSAFE_NavigationContext, useLocation, type Navigator, type To } from "react-router-dom";
import { Confirm } from "./Confirm";

export interface LeaveGuard {
  /** Do `then` at once when there is nothing to lose; else once the person says that what they typed may go. */
  leave: (then: () => void) => void;
  /** The question, while it is asked: render it. */
  asking: ReactElement | null;
}

/** Guard what is typed on a page while there is something to lose (`unsaved`). Going to another page of the area, by a
 * link, a menu or the browser's Back, asks first, as does `leave`; closing the tab or going to another area has the
 * browser ask. */
export function useLeaveGuard(unsaved: boolean): LeaveGuard {
  const [pending, setPending] = useState<(() => void) | null>(null);
  const ask = useCallback((then: () => void) => setPending(() => then), []);
  useAskOnNavigation(unsaved, ask);
  useAskOnBack(unsaved, ask);
  useAskOnClose(unsaved);
  return {
    leave: (then) => {
      if (unsaved) ask(then);
      else then();
    },
    asking: pending && (
      <Confirm
        title="Discard what you typed?"
        body="It isn't saved."
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        danger
        onConfirm={pending}
        onClose={() => setPending(null)}
      />
    ),
  };
}

type Ask = (then: () => void) => void;

/** The path that a navigation goes to, as the browser has it; undefined for one that stays on the page. */
function pathOf(to: To): string | undefined {
  return (typeof to === "string" ? parsePath(to) : to).pathname;
}

/** The page's own path, as the browser has it: under the area's. */
function usePagePath(): string {
  const { basename } = useContext(UNSAFE_NavigationContext);
  const { pathname } = useLocation();
  return basename === "/" ? pathname : `${basename}${pathname}`;
}

/** Ask before a link, or anything else that calls `navigate`, leaves the page; what changes only the query or the hash
 * goes on. The router blocks navigations itself only when it is a data router, which an area's isn't, so its
 * `navigator` is the one place every navigation passes through. */
function useAskOnNavigation(active: boolean, ask: Ask): void {
  const { navigator } = useContext(UNSAFE_NavigationContext);
  const here = usePagePath();
  useEffect(() => {
    if (!active) return;
    const push: Navigator["push"] = navigator.push.bind(navigator);
    const replace: Navigator["replace"] = navigator.replace.bind(navigator);
    const guarding = { on: true };
    const guarded =
      (go: Navigator["push"]): Navigator["push"] =>
      (to, state, opts) => {
        const path = pathOf(to);
        if (!guarding.on || path === undefined || path === here) go(to, state, opts);
        else ask(() => go(to, state, opts));
      };
    const own = { push: guarded(push), replace: guarded(replace) };
    Object.assign(navigator, own);
    return () => {
      guarding.on = false; // a guard that started after this one may still go through it
      if (navigator.push === own.push) navigator.push = push;
      if (navigator.replace === own.replace) navigator.replace = replace;
    };
  }, [active, ask, navigator, here]);
}

/** What catches Back and Forward, while a page guards what is typed on it. */
let caughtBy: ((e: PopStateEvent) => void) | null = null;

// The router must not hear a move that is caught. A browser calls the window's listeners in the order they were added,
// whatever their phase, so this one is added as the module loads, before any area draws its router.
window.addEventListener("popstate", (e) => caughtBy?.(e));

/** The place of the entry the browser shows in its history, which the router numbers. */
function historyPlace(): number | null {
  const state: unknown = window.history.state;
  if (typeof state !== "object" || state === null || !("idx" in state)) return null;
  return typeof state.idx === "number" ? state.idx : null;
}

/** Ask before Back or Forward leaves the page. The browser has moved by the time it says so: it is sent back, unseen by
 * the router, and goes again once the person agrees. */
function useAskOnBack(active: boolean, ask: Ask): void {
  const place = useRef<number | null>(null);
  const { key } = useLocation();
  useEffect(() => {
    place.current = historyPlace();
  }, [key]);
  useEffect(() => {
    if (!active) return;
    return catchBack(window.location.pathname, place, ask);
  }, [active, ask, key]);
}

/** Catch the moves of Back and Forward away from `path`; returns what stops it. */
function catchBack(path: string, place: RefObject<number | null>, ask: Ask): () => void {
  let returning = false; // the move under way is the one back here
  let allowed = false;
  const onPop = (e: PopStateEvent): void => {
    if (returning) {
      returning = false;
      e.stopImmediatePropagation();
      return;
    }
    const [from, to] = [place.current, historyPlace()];
    if (allowed || from === null || to === null || window.location.pathname === path) return;
    e.stopImmediatePropagation();
    returning = true;
    window.history.go(from - to);
    ask(() => {
      allowed = true;
      window.history.go(to - from);
    });
  };
  caughtBy = onPop;
  return () => {
    if (caughtBy === onPop) caughtBy = null;
  };
}

/** Have the browser ask before the tab closes, reloads, or goes to another area. */
function useAskOnClose(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    const onUnload = (e: BeforeUnloadEvent): void => e.preventDefault();
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, [active]);
}
