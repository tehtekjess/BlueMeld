// Where a tooltip, or a menu that opens fixed (`Menu`'s `placement="fixed"`), goes: next to its trigger,
// inside the viewport.

/** The room between a trigger and its tooltip, in px. */
export const TIP_GAP_PX = 6;
/** The least room a tooltip keeps from the viewport's edges, in px. */
export const TIP_MARGIN_PX = 8;
const HALF = 2;

/** Where the tooltip goes first: under the trigger (above when there is no room), centred on it or, for a menu,
 * from its left edge (`below-start`); or beside it (to the right, else to the left) for a row in a list, where
 * it would cover the next rows. */
export type TipPlacement = "below" | "below-start" | "side";

/** A box in viewport coordinates, as `getBoundingClientRect` gives it. */
export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Size {
  width: number;
  height: number;
}

/** `value` moved into [min, max]; `min` when the range is empty (a tooltip larger than the viewport). */
function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(value, max));
}

/** How far (px) a menu that opens in the page's flow moves sideways to stay inside a viewport this wide: 0 while it
 * does. */
export function nudgeInto({ left, width }: Pick<Box, "left" | "width">, viewportWidth: number): number {
  if (left >= 0 && left + width <= viewportWidth) return 0;
  return clamp(left, TIP_MARGIN_PX, viewportWidth - TIP_MARGIN_PX - width) - left;
}

/** The tooltip's top-left corner (viewport px, for `position: fixed`) next to `anchor`, kept inside the
 * viewport by `TIP_MARGIN_PX`. */
export function placeTip(
  anchor: Box,
  tip: Size,
  viewport: Size,
  placement: TipPlacement,
): { left: number; top: number } {
  const maxLeft = viewport.width - TIP_MARGIN_PX - tip.width;
  const maxTop = viewport.height - TIP_MARGIN_PX - tip.height;
  if (placement === "side") {
    const right = anchor.left + anchor.width + TIP_GAP_PX;
    const leftSide = anchor.left - TIP_GAP_PX - tip.width;
    const left = right <= maxLeft || leftSide < TIP_MARGIN_PX ? right : leftSide;
    return { left: clamp(left, TIP_MARGIN_PX, maxLeft), top: clamp(anchor.top, TIP_MARGIN_PX, maxTop) };
  }
  const below = anchor.top + anchor.height + TIP_GAP_PX;
  const above = anchor.top - TIP_GAP_PX - tip.height;
  const top = below <= maxTop || above < TIP_MARGIN_PX ? below : above;
  const left = placement === "below-start" ? anchor.left : anchor.left + anchor.width / HALF - tip.width / HALF;
  return { left: clamp(left, TIP_MARGIN_PX, maxLeft), top: clamp(top, TIP_MARGIN_PX, maxTop) };
}
