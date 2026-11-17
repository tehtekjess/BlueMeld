// Showing something a coach answer opens (SPEC Part 9): a card in the stream, a TTP report in its drawer, or an
// event, evidence item or value in the side pane, scrolled to and briefly highlighted.
import type { CoachRef } from "@shared/board/coachLinks";
import { announceReveal } from "../common/revealEvents";
import type { SideTab } from "../ctx";

/** The side-pane tab, and the row's data attribute, of what is shown there. */
const IN_SIDE_PANE: Readonly<Partial<Record<CoachRef["kind"], [SideTab, string]>>> = {
  event: ["events", "data-event-id"],
  evidence: ["evidence", "data-evidence-id"],
  observable: ["observables", "data-observable-id"],
};
/** How long a shown row stays highlighted, and how long to wait for a tab to draw it. */
export const REVEAL_HIGHLIGHT_MS = 1800;
const WAIT_FOR_ROW_MS = 1500;
const POLL_MS = 50;
export const REVEALED_CLASS = "revealed";

/** Scroll the element `selector` finds into view, once it is drawn, and highlight it for a moment. */
export function flashWhenShown(selector: string, wait = WAIT_FOR_ROW_MS): void {
  const until = Date.now() + wait;
  const look = (): void => {
    const el = document.querySelector<HTMLElement>(selector);
    if (!el) {
      if (Date.now() < until) setTimeout(look, POLL_MS);
      return;
    }
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    el.classList.add(REVEALED_CLASS);
    setTimeout(() => el.classList.remove(REVEALED_CLASS), REVEAL_HIGHLIGHT_MS);
  };
  // The first look comes after the click's own render: React sets a card's className as it draws it selected, which
  // would drop a highlight added in the click itself (a card already in view).
  setTimeout(look, 0);
}

export interface RevealTargets {
  focusCard: (id: string) => void;
  openTtp: (id: string) => void;
  setTab: (t: SideTab) => void;
}

/** Show `ref`: the card in the stream, the report in its drawer, or the row in its side-pane tab. */
export function reveal(t: RevealTargets, ref: CoachRef): void {
  if (ref.kind === "card") {
    t.focusCard(ref.id);
    flashWhenShown(`[data-card-id="${CSS.escape(ref.id)}"]`);
    return;
  }
  if (ref.kind === "ttp") {
    t.openTtp(ref.id);
    return;
  }
  const side = IN_SIDE_PANE[ref.kind];
  if (!side) return;
  t.setTab(side[0]);
  announceReveal(ref);
  flashWhenShown(`[${side[1]}="${CSS.escape(ref.id)}"]`);
}
