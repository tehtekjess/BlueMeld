// Whether one of the plan's blocks is folded to its heading, remembered for this person in this browser.
import { useCallback, useState } from "react";

const PREFIX = "bluemeld.plan.fold.";

function stored(key: string): boolean {
  try {
    return localStorage.getItem(PREFIX + key) === "1";
  } catch {
    return false; // storage is a convenience only
  }
}

/** The block's folded state and a toggle that remembers it. */
export function useFold(key: string): [boolean, () => void] {
  const [folded, setFolded] = useState(() => stored(key));
  const toggle = useCallback(() => {
    const next = !folded;
    setFolded(next);
    try {
      localStorage.setItem(PREFIX + key, next ? "1" : "0");
    } catch {
      /* a convenience only */
    }
  }, [folded, key]);
  return [folded, toggle];
}
