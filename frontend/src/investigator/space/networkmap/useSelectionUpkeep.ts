import { useEffect, type Dispatch, type SetStateAction } from "react";
import type { MapData } from "@shared/types";
import { hasEscapeLayer } from "@shared/ui/escapeLayer";

/**
 * Keeps the map's selection tidy: systems that vanished (merged away) leave it, and Escape clears
 * it unless a dialog, a menu or the system drawer is open (Escape is theirs: they are escape layers).
 */
export function useSelectionUpkeep(
  data: MapData | undefined,
  selected: readonly string[],
  setSelected: Dispatch<SetStateAction<string[]>>,
): void {
  useEffect(() => {
    if (!data) return;
    const ids = new Set(data.nodes.map((n) => n.id));
    setSelected((s) => (s.every((x) => ids.has(x)) ? s : s.filter((x) => ids.has(x))));
  }, [data, setSelected]);

  const count = selected.length;
  useEffect(() => {
    if (!count) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape" && !hasEscapeLayer() && !document.querySelector(".overlay, .sys-drawer")) setSelected([]);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [count, setSelected]);
}
