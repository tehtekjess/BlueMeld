// What a board and its details window say to each other (SPEC Part 9, "The details in a window of their own"). Each
// has its own copy of the board; they are paired by an id the board makes, and only what one does to the other is said
// here, over a BroadcastChannel of that id.
import type { CoachRef } from "@shared/board/coachLinks";
import type { SideTab } from "../ctx";
import type { Selection } from "./ttpSelection";

/** The query parameter that holds the pair's id, in the window's address. */
export const PAIR_PARAM = "board";
/** The window's own page under a board's path. */
export const DETAILS_PATH = "details";

export type DetailsMessage =
  /** Either: this tab is open. */
  | { t: "tab"; tab: SideTab }
  /** The window: it has loaded and listens. */
  | { t: "ready" }
  /** The board: it is there, and the window is still its own. */
  | { t: "hello"; tab: SideTab }
  /** The window: Put back was pressed there. */
  | { t: "putBack" }
  /** The board: close, the pane is back on the board or the board is gone. */
  | { t: "close" }
  /** The board: show another board's details, at this path. */
  | { t: "go"; path: string }
  /** The board: the events and cards picked for a TTP report. */
  | { t: "selection"; sel: Selection }
  /** The window: an event was ticked or unticked. */
  | { t: "toggleEvent"; id: string }
  /** The window: open this on the board. */
  | { t: "openTtp"; id: string | null }
  | { t: "focusCard"; id: string }
  /** The board: show this in the pane, as a coach's answer opens it. */
  | { t: "reveal"; ref: CoachRef };

export interface DetailsLink {
  say: (m: DetailsMessage) => void;
  /** Hear the other side with `onMessage` from now on. */
  listen: (onMessage: (m: DetailsMessage) => void) => void;
  close: () => void;
}

/** The window's address for the board at `path` (`/app/w/…/i/…`) and the pair `id`. */
export function detailsUrl(path: string, id: string): string {
  return `${path}/${DETAILS_PATH}?${PAIR_PARAM}=${encodeURIComponent(id)}`;
}

/** Listen to the other side of the pair `id`, and speak to it. */
export function openDetailsLink(id: string, onMessage: (m: DetailsMessage) => void): DetailsLink {
  const channel = new BroadcastChannel(`bluemeld.details.${id}`);
  let heard = onMessage;
  channel.onmessage = (e: MessageEvent<DetailsMessage>) => heard(e.data);
  let open = true;
  return {
    say: (m) => {
      if (open) channel.postMessage(m);
    },
    listen: (fn) => {
      heard = fn;
    },
    close: () => {
      open = false;
      channel.close();
    },
  };
}
