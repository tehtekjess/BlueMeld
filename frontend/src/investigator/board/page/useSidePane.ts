// Where the board's side pane is: on the board, folded into the strip at its right edge, or in a window of its own
// (SPEC Part 9, "Side pane tabs"). The window belongs to the browser tab, not to one board: going to another board
// takes it along, and leaving the boards closes it.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "@shared/toast";
import type { SideTab } from "../ctx";
import { detailsUrl, openDetailsLink, type DetailsLink, type DetailsMessage } from "./detailsLink";
import { useSideTab } from "./useSideTab";

export type PanePlace = "board" | "folded" | "window";

export const FOLDED_KEY = "bluemeld.board.pane-folded";
/** The window's name: one per browser tab's boards. */
export const WINDOW_NAME = "bluemeld-details";
/** The window's size the first time; the browser keeps it on a screen. */
const WINDOW_FEATURES = "popup,width=680,height=900";
/** How often the board looks whether its window is still open. A window that reloads, or shows another board's
 * details, stays open; one the person closed, or that crashed, is gone however it went: a browser need not say so. */
export const WINDOW_CHECK_MS = 500;
/** How long a board that went away may take to be followed by another one before its window closes. */
const NEXT_BOARD_MS = 1000;

/** The window this browser tab has open, if any, kept across its boards. */
interface Detached {
  link: DetailsLink;
  win: Window | null;
  /** The board page that has it now; a page that has gone leaves it unclaimed. */
  claimed: symbol | null;
}
let detached: Detached | null = null;

/** Close the window and forget it. */
export function closeDetached(): void {
  detached?.link.say({ t: "close" });
  detached?.link.close();
  detached = null;
}

function storedFolded(): boolean {
  try {
    return localStorage.getItem(FOLDED_KEY) === "1";
  } catch {
    return false;
  }
}

function rememberFolded(folded: boolean): void {
  try {
    localStorage.setItem(FOLDED_KEY, folded ? "1" : "0");
  } catch {
    /* a convenience only */
  }
}

export interface SidePane {
  tab: SideTab;
  /** Show a tab: the pane opens when it is folded, and its window shows it, in front, when it is in one. */
  setTab: (t: SideTab) => void;
  place: PanePlace;
  fold: () => void;
  unfold: () => void;
  /** Open the pane in a window of its own; a browser that blocks the window says so, and the pane stays. */
  detach: () => void;
  /** Close the window, and open the pane on the board. */
  putBack: () => void;
  /** Say something to the window, when there is one. */
  say: (m: DetailsMessage) => void;
}

/** Whether the pane is folded away, as this browser last left it, and a setter that remembers it. */
function useFolded(): [boolean, (folded: boolean) => void] {
  const [folded, setFolded] = useState(storedFolded);
  return [
    folded,
    (f) => {
      rememberFolded(f);
      setFolded(f);
    },
  ];
}

/** This board's hold on the tab's window: whether it has one, and what it does with it. */
interface WindowHold {
  open: boolean;
  say: (m: DetailsMessage) => void;
  detach: () => void;
  putBack: () => void;
  focus: () => void;
}

/** What the window says, as the board hears it: Put back brings the pane back, a window that loaded is greeted with
 * the open tab, and the rest goes to `others`. */
function windowListener(o: {
  back: () => void;
  greet: () => void;
  storeTab: (t: SideTab) => void;
  others: { current: (m: DetailsMessage) => void };
}): (m: DetailsMessage) => void {
  return (m) => {
    if (m.t === "putBack") o.back();
    else if (m.t === "ready") {
      o.greet();
      o.others.current(m);
    } else if (m.t === "tab") o.storeTab(m.tab);
    else o.others.current(m);
  };
}

/** The window of the board at `path`: one kept from the board before is claimed, and one left unclaimed when this board
 * goes closes, unless the next board takes it first. `onBack` runs when the window ends, however it ends. */
function useWindowHold(
  path: string,
  inWindow: boolean,
  tab: { now: SideTab; store: (t: SideTab) => void },
  on: { message: (m: DetailsMessage) => void; back: () => void },
): WindowHold {
  const [open, setOpen] = useState(() => !inWindow && !!detached);
  const me = useRef(Symbol(path));
  const others = useRef(on.message);
  const onBack = useRef(on.back);
  const tabNow = useRef(tab.now);
  useEffect(() => {
    others.current = on.message;
    onBack.current = on.back;
    tabNow.current = tab.now;
  });
  const say = useCallback((m: DetailsMessage) => {
    if (detached?.claimed === me.current) detached.link.say(m);
  }, []);
  const back = useCallback(() => {
    closeDetached();
    setOpen(false);
    onBack.current();
  }, []);
  const store = tab.store;
  const listen = useMemo(
    () => windowListener({ back, greet: () => say({ t: "hello", tab: tabNow.current }), storeTab: store, others }),
    [back, say, store],
  );
  useEffect(() => {
    if (inWindow) return undefined;
    return claim(me.current, path, listen);
  }, [path, listen, inWindow]);
  useEffect(() => {
    if (!open) return undefined;
    const check = window.setInterval(() => {
      if (detached?.win?.closed) back();
    }, WINDOW_CHECK_MS);
    return () => window.clearInterval(check);
  }, [open, back]);
  const detach = (): void => {
    closeDetached();
    const id = crypto.randomUUID();
    const link = openDetailsLink(id, listen);
    const win = window.open(detailsUrl(path, id), WINDOW_NAME, WINDOW_FEATURES);
    if (!win) {
      link.close();
      toast("The browser blocked the window. Allow pop-ups for BlueMeld, then try again", { error: true });
      return;
    }
    detached = { link, win, claimed: me.current };
    setOpen(true);
  };
  return { open, say, detach, putBack: back, focus: () => detached?.win?.focus() };
}

/** Claim the tab's window for the board `mine` at `path`; the cleanup lets it go, to the next board or to be closed. */
function claim(mine: symbol, path: string, listen: (m: DetailsMessage) => void): () => void {
  if (detached) {
    detached.claimed = mine;
    detached.link.listen(listen);
    detached.link.say({ t: "go", path });
  }
  const leave = (): void => closeDetached();
  window.addEventListener("pagehide", leave);
  return () => {
    window.removeEventListener("pagehide", leave);
    if (detached?.claimed !== mine) return;
    detached.claimed = null;
    window.setTimeout(() => {
      if (detached && !detached.claimed) closeDetached();
    }, NEXT_BOARD_MS);
  };
}

/** Where the pane is: in the window it is always shown in; on a board, in its window, folded, or there. */
function placeOf(o: { inWindow: boolean; detached: boolean; folded: boolean }): PanePlace {
  if (o.inWindow) return "board";
  if (o.detached) return "window";
  return o.folded ? "folded" : "board";
}

/** The side pane of the board at `path` (`/app/w/…/i/…`). `onMessage` hears what the window asks of the board. In the
 * window itself (`inWindow`) the pane is where it is shown, and nothing else. */
export function useSidePane(path: string, inWindow: boolean, onMessage: (m: DetailsMessage) => void): SidePane {
  const [tab, storeTab] = useSideTab();
  const [folded, setFolded] = useFolded();
  // the window ends with the pane on the board, open, even if it was folded when the window opened
  const hold = useWindowHold(
    path,
    inWindow,
    { now: tab, store: storeTab },
    { message: onMessage, back: () => setFolded(false) },
  );
  const place = placeOf({ inWindow, detached: hold.open, folded });
  return {
    tab,
    setTab: (t) => {
      storeTab(t);
      if (place === "folded") setFolded(false);
      if (place !== "window") return;
      hold.say({ t: "tab", tab: t });
      hold.focus();
    },
    place,
    fold: () => setFolded(true),
    unfold: () => setFolded(false),
    detach: hold.detach,
    putBack: hold.putBack,
    say: hold.say,
  };
}
