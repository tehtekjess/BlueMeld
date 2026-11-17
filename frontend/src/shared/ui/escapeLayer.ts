import { useEffect, useRef } from "react";

// Escape layers: dialogs, drawers and full-screen players register here, and Escape goes to the
// topmost one only, so one press never closes a dialog and the dialog under it.
const escapeLayers: symbol[] = [];

/** Run `onEscape` when Escape is pressed and this is the topmost open layer. */
export function useEscapeLayer(onEscape: () => void, active = true): void {
  const fn = useRef(onEscape);
  fn.current = onEscape;
  useEffect(() => {
    if (!active) return;
    const id = Symbol("escape-layer");
    escapeLayers.push(id);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || escapeLayers[escapeLayers.length - 1] !== id) return;
      e.stopPropagation();
      fn.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      const i = escapeLayers.lastIndexOf(id);
      if (i >= 0) escapeLayers.splice(i, 1);
    };
  }, [active]);
}

/** True while any dialog, drawer or player has registered an Escape layer. */
export function hasEscapeLayer(): boolean {
  return escapeLayers.length > 0;
}
