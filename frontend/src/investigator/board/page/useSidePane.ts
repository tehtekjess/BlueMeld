// Where the board's side pane is: on the board, folded into the strip at its right edge, or in a window of its own.
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "@shared/toast";
import type { SideTab } from "../ctx";
import { openDetailsLink, PAIR_PARAM, type DetailsLink, type DetailsMessage } from "./detailsLink";
import { useSideTab } from "./useSideTab";

export type PanePlace = "board" | "folded" | "window";

const FOLDED_KEY = "bluemeld.board.pane-folded";
/** The window's size the first time; the browser keeps it on the screen. */
const WINDOW_SIZE = { width: 680, height: 900 };

export interface SidePane {
  tab: SideTab;
  /** Show a tab: the pane opens when it is folded, and its window shows it when it is detached. */
  setTab: (t: SideTab) => void;
  place: PanePlace;
  fold: () => void;
  unfold: () => void;
  detach: () => void;
  putBack: () => void;
  /** Say something to the window, when there is one. */
  say: (m: DetailsMessage) => void;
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

/** The side pane of the board at `path`. `onMessage` hears what the window says, its own comings and goings aside. */
export function useSidePane(path: string, onMessage: (m: DetailsMessage) => void): SidePane {
  const [tab, storeTab] = useSideTab();
  const [place, setPlace] = useState<PanePlace>(() => (storedFolded() ? "folded" : "board"));
  const link = useRef<DetailsLink | null>(null);
  const heard = useRef(onMessage);
  useEffect(() => {
    heard.current = onMessage;
  });

  const say = useCallback((m: DetailsMessage) => link.current?.say(m), []);
  const back = useCallback(() => {
    link.current?.close();
    link.current = null;
    setPlace("board");
  }, []);
  // the board is left: its window goes with it
  useEffect(() => {
    const leave = (): void => say({ t: "close" });
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      leave();
      link.current?.close();
      link.current = null;
    };
  }, [say]);

  const detach = (): void => {
    const id = crypto.randomUUID();
    link.current = openDetailsLink(id, (m) => {
      if (m.t === "closed") back();
      else if (m.t === "tab") storeTab(m.tab);
      else heard.current(m);
    });
    const size = `popup,width=${WINDOW_SIZE.width},height=${WINDOW_SIZE.height}`;
    if (window.open(`${path}/details?${PAIR_PARAM}=${id}`, "bluemeld-details", size)) {
      setPlace("window");
      return;
    }
    back();
    toast("The browser blocked the window. Allow pop-ups for BlueMeld, then try again", { error: true });
  };
  const open = (folded: boolean): void => {
    rememberFolded(folded);
    setPlace(folded ? "folded" : "board");
  };
  return {
    tab,
    setTab: (t) => {
      storeTab(t);
      if (place === "folded") open(false);
      say({ t: "tab", tab: t });
    },
    place,
    fold: () => open(true),
    unfold: () => open(false),
    detach,
    putBack: () => {
      say({ t: "close" });
      back();
    },
    say,
  };
}
