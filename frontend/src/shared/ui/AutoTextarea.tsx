import { useEffect, useLayoutEffect, useRef, type ReactElement, type TextareaHTMLAttributes } from "react";
import { cx } from "./cx";

/** AutoTextarea's sizing, in pixels. */
const AUTO_TEXTAREA_PX = {
  /** The line height to assume when the computed style doesn't give one. */
  fallbackLineHeight: 20,
  /** Padding and borders added to the rows at the smallest height. */
  minExtra: 14,
  /** Padding and borders added to the rows at the largest height. */
  maxExtra: 16,
  /** The borders, which `scrollHeight` leaves out. */
  borders: 2,
} as const;

/** Size the textarea to its content, between `minRows` and `maxRows` rows. */
function fitRows(el: HTMLTextAreaElement, minRows: number, maxRows: number): void {
  el.style.height = "auto";
  const lh = parseFloat(getComputedStyle(el).lineHeight) || AUTO_TEXTAREA_PX.fallbackLineHeight;
  const max = lh * maxRows + AUTO_TEXTAREA_PX.maxExtra;
  const fit = Math.min(el.scrollHeight + AUTO_TEXTAREA_PX.borders, max);
  el.style.height = `${Math.max(lh * minRows + AUTO_TEXTAREA_PX.minExtra, fit)}px`;
  el.style.overflowY = el.scrollHeight > max ? "auto" : "hidden";
}

/** Textarea that grows with its content, from `minRows` to `maxRows` rows. It sizes again when its width changes,
 * as when the window is resized or the layout around it stacks, since the same text then takes more or fewer lines. */
export function AutoTextarea({
  minRows = 2,
  maxRows = 24,
  className,
  ...rest
}: TextareaHTMLAttributes<HTMLTextAreaElement> & { minRows?: number; maxRows?: number }): ReactElement {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  useLayoutEffect(() => {
    if (ref.current) fitRows(ref.current, minRows, maxRows);
  });
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let width = el.clientWidth;
    const watch = new ResizeObserver(() => {
      if (el.clientWidth === width) return; // its own height changes don't count
      width = el.clientWidth;
      fitRows(el, minRows, maxRows);
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, [minRows, maxRows]);
  return <textarea ref={ref} className={cx("textarea", className)} rows={minRows} {...rest} />;
}
