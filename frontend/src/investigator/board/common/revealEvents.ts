// Word that a coach answer opens something in the side pane (page/reveal.ts sends it), for a tab already showing
// that may be hiding it.
import { useEffect, useRef } from "react";
import type { CoachRef } from "@shared/board/coachLinks";

const revealing = new EventTarget();
const REVEAL_EVENT = "reveal";

/** Say that `ref` is being opened in the side pane. */
export function announceReveal(ref: CoachRef): void {
  revealing.dispatchEvent(new CustomEvent<CoachRef>(REVEAL_EVENT, { detail: ref }));
}

/** Call `show` with the id of each `kind` of thing a coach answer opens while the calling tab is showing, so the tab
 * can draw it: the Observables tab clears a filter that hides the value. (A tab drawn by the reveal starts
 * unfiltered.) */
export function useOnReveal(kind: CoachRef["kind"], show: (id: string) => void): void {
  const latest = useRef(show);
  latest.current = show;
  useEffect(() => {
    const heard = (e: Event): void => {
      const ref = (e as CustomEvent<CoachRef>).detail;
      if (ref.kind === kind) latest.current(ref.id);
    };
    revealing.addEventListener(REVEAL_EVENT, heard);
    return () => revealing.removeEventListener(REVEAL_EVENT, heard);
  }, [kind]);
}
