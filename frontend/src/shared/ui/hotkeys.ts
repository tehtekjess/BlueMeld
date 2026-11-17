import { useEffect, useRef } from "react";
import { hasEscapeLayer } from "./escapeLayer";

/** Whether a key press goes into a text field rather than to the page's shortcuts. */
export function isTyping(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null;
  if (!t) return false;
  const tag = t.tagName;
  if (tag === "INPUT") {
    // a focused checkbox or button is not typing: shortcuts still apply (e.g. Shift+T after ticking events)
    const type = (t as HTMLInputElement).type;
    return !["checkbox", "radio", "button", "submit", "reset", "range", "color", "file"].includes(type);
  }
  return tag === "TEXTAREA" || tag === "SELECT" || t.isContentEditable;
}

/** A key the page's shortcuts leave alone: with Ctrl or Cmd, under a modal, or an Escape that belongs to
 * an open escape layer (a menu, picker, drawer or player). */
function notForThePage(e: KeyboardEvent): boolean {
  if (e.ctrlKey || e.metaKey || document.querySelector(".overlay")) return true;
  return e.key === "Escape" && hasEscapeLayer();
}

/** Single-key shortcuts when not typing; Alt+key always. The handlers from the latest render run. Escape
 * belongs to the topmost escape layer (a menu, picker, drawer or player) while one is open. */
export function useHotkeys(map: Record<string, (e: KeyboardEvent) => void>): void {
  const mapRef = useRef(map);
  mapRef.current = map;
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (notForThePage(e)) return;
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      const typing = isTyping(e);
      if (typing && !e.altKey) return;
      const keys = mapRef.current;
      const fn = keys[k] ?? (e.altKey ? keys[`alt+${e.code.replace("Key", "").toLowerCase()}`] : undefined);
      if (fn) {
        e.preventDefault();
        fn(e);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
