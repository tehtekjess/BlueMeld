// Hopping between adjacent boards and back (Alt+←), along this tab's breadcrumbs.
import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { isTyping } from "@shared/ui/hotkeys";
import type { OtherBoard } from "../ctx";
import { loadHops, saveHops, type HopEntry } from "./hops";

export interface HopTrail {
  /** The board the last hop came from, when that hop led here: the crumb back (Alt+←). On a board
   * reached another way (the list, a link), there is none. */
  back: HopEntry | undefined;
  /** Go to another board (optionally with one of its TTP reports open), leaving a breadcrumb. */
  hop: (other: OtherBoard, ttpId?: string) => void;
  /** Back to the board the last hop came from. */
  hopBack: () => void;
}

/** The last breadcrumb, when its hop led to board `invId`. */
function crumbBackFrom(hops: readonly HopEntry[], invId: string): HopEntry | undefined {
  const last = hops.at(-1);
  return last?.to === invId ? last : undefined;
}

/** The hop breadcrumbs of this tab. `here` is the board on screen (null while it loads). Alt+←
 * goes back, except while typing (it moves by word there) or under an overlay. */
export function useHopTrail({ wsId, invId, here }: { wsId: string; invId: string; here: OtherBoard | null }): HopTrail {
  const nav = useNavigate();
  const [hops, setHops] = useState<HopEntry[]>(loadHops);

  // back on a board we hopped from: drop its breadcrumb
  useEffect(() => {
    const h = loadHops();
    if (h.at(-1)?.id === invId) {
      h.pop();
      saveHops(h);
    }
    setHops(h);
  }, [invId]);

  const hop = (other: OtherBoard, ttpId?: string): void => {
    if (!here) return;
    const h = [...loadHops(), { id: here.id, ws: wsId, number: here.number, title: here.title, to: other.id }];
    saveHops(h);
    setHops(h);
    void nav(`/w/${wsId}/i/${other.id}${ttpId ? `?ttp=${ttpId}` : ""}`);
  };
  const hopBack = useCallback(() => {
    const h = loadHops();
    if (!crumbBackFrom(h, invId)) return;
    const last = h.pop();
    if (!last) return;
    saveHops(h);
    setHops(h);
    void nav(`/w/${last.ws}/i/${last.id}`);
  }, [nav, invId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!e.altKey || e.key !== "ArrowLeft" || isTyping(e) || document.querySelector(".overlay")) return;
      if (!crumbBackFrom(loadHops(), invId)) return;
      e.preventDefault();
      hopBack();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hopBack, invId]);

  return { back: crumbBackFrom(hops, invId), hop, hopBack };
}
