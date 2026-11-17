// The side pane's open tab, remembered across visits.
import { useCallback, useState } from "react";
import { TAB_ORDER, type SideTab } from "../ctx";

const TAB_KEY = "bluemeld.board.tab";

function storedTab(): SideTab {
  try {
    const t = localStorage.getItem(TAB_KEY);
    return TAB_ORDER.find((x) => x === t) ?? "summary";
  } catch {
    return "summary";
  }
}

/** The open tab and a setter that also remembers it (in local storage, when it can). */
export function useSideTab(): [SideTab, (t: SideTab) => void] {
  const [tab, setTabState] = useState<SideTab>(storedTab);
  const setTab = useCallback((t: SideTab) => {
    setTabState(t);
    try {
      localStorage.setItem(TAB_KEY, t);
    } catch {
      /* a convenience only */
    }
  }, []);
  return [tab, setTab];
}
