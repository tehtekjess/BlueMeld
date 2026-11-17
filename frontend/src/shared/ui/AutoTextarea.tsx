import { useLayoutEffect, useRef, type ReactElement, type TextareaHTMLAttributes } from "react";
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

/** Textarea that grows with its content, from `minRows` to `maxRows` rows. */
export function AutoTextarea({
  minRows = 2,
  maxRows = 24,
  className,
  ...rest
}: TextareaHTMLAttributes<HTMLTextAreaElement> & { minRows?: number; maxRows?: number }): ReactElement {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    const lh = parseFloat(getComputedStyle(el).lineHeight) || AUTO_TEXTAREA_PX.fallbackLineHeight;
    const max = lh * maxRows + AUTO_TEXTAREA_PX.maxExtra;
    const fit = Math.min(el.scrollHeight + AUTO_TEXTAREA_PX.borders, max);
    el.style.height = `${Math.max(lh * minRows + AUTO_TEXTAREA_PX.minExtra, fit)}px`;
    el.style.overflowY = el.scrollHeight > max ? "auto" : "hidden";
  });
  return <textarea ref={ref} className={cx("textarea", className)} rows={minRows} {...rest} />;
}
