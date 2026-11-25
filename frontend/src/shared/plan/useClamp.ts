// Whether a text cut to a few lines (CSS line-clamp) really hides something, so Show more appears only then.
import { useLayoutEffect, useState, type RefObject } from "react";

/** Whether `el`, while clamped, hides text: its content is taller than its box. Measured again when its width changes
 * (a resized window wraps the text differently) and when the text does. */
export function useClamped(el: RefObject<HTMLElement | null>, text: string, clamped: boolean): boolean {
  const [hides, setHides] = useState(false);
  useLayoutEffect(() => {
    const node = el.current;
    if (!node || !clamped) return;
    const measure = (): void => setHides(node.scrollHeight > node.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(measure);
    watch.observe(node);
    return () => watch.disconnect();
  }, [el, text, clamped]);
  return hides;
}
