// What the board and its details window say to each other: one board's page and one window, paired by an id the board
// makes. Each has its own copy of the page; only what one does to the other is said here.
import type { CoachRef } from "@shared/board/coachLinks";
import type { SideTab } from "../ctx";
import type { Selection } from "./ttpSelection";

/** The query parameter that holds the pair's id, in the window's address. */
export const PAIR_PARAM = "board";

export type DetailsMessage =
  /** Either: show this tab. */
  | { t: "tab"; tab: SideTab }
  /** The window: it is open and listening. */
  | { t: "ready" }
  /** The window: it closed, or Put back was pressed there. */
  | { t: "closed" }
  /** The board: close, the pane is back or the board is gone. */
  | { t: "close" }
  /** The board: the events and cards picked there. */
  | { t: "selection"; sel: Selection }
  /** The window: an event was ticked or unticked. */
  | { t: "toggleEvent"; id: string }
  /** The window: open this on the board. */
  | { t: "openTtp"; id: string | null }
  | { t: "focusCard"; id: string }
  | { t: "reportAsTtp" }
  /** The board: show this in the pane. */
  | { t: "reveal"; ref: CoachRef };

export interface DetailsLink {
  say: (m: DetailsMessage) => void;
  close: () => void;
}

/** Listen to the other side of the pair `id`, and speak to it. */
export function openDetailsLink(id: string, onMessage: (m: DetailsMessage) => void): DetailsLink {
  const channel = new BroadcastChannel(`bluemeld.details.${id}`);
  channel.onmessage = (e: MessageEvent<DetailsMessage>) => onMessage(e.data);
  return { say: (m) => channel.postMessage(m), close: () => channel.close() };
}
