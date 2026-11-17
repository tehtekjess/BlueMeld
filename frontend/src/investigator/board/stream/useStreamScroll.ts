// Scrolling the stream: stay at the bottom as cards arrive, and bring the selected card into view.
import { useEffect, useLayoutEffect, useRef, type RefObject, type UIEvent } from "react";
import type { Virtualizer } from "@tanstack/react-virtual";

/** Card heights are measured as they render, so the stream keeps pinning to the bottom for this
 * many frames until the total size settles. */
const PIN_FRAMES = 8;
/** Within this distance of the bottom, the reader is "at the bottom" and new cards keep it there. */
const NEAR_BOTTOM_PX = 160;

function pinToBottom(el: HTMLElement): void {
  let frames = 0;
  const pin = (): void => {
    el.scrollTop = el.scrollHeight;
    frames += 1;
    if (frames < PIN_FRAMES) requestAnimationFrame(pin);
  };
  requestAnimationFrame(pin);
}

/** Keeps the stream at the bottom when new cards arrive and the reader was already near it (and
 * on the first load). Returns the scroll handler that tracks where the reader is. */
export function useStickToBottom(ref: RefObject<HTMLElement | null>, count: number): (e: UIEvent<HTMLElement>) => void {
  const lastCount = useRef(0);
  const nearBottom = useRef(true);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || count === lastCount.current) return;
    if (nearBottom.current || lastCount.current === 0) pinToBottom(el);
    lastCount.current = count;
  }, [ref, count]);
  return (e) => {
    const el = e.currentTarget;
    nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
  };
}

/** Scrolls the selected card into view when the selection changes, or a card is focused (`focused` counts them:
 * the card focused may be the one already selected, and off-screen, so out of the virtualized rows), and only then:
 * a new card arriving doesn't pull the view back to it. */
export function useScrollToSelected(
  virt: Virtualizer<HTMLDivElement, Element>,
  ids: readonly { id: string }[],
  selectedId: string | null,
  focused = 0,
): void {
  const latest = useRef(ids);
  latest.current = ids;
  useEffect(() => {
    if (!selectedId) return;
    const i = latest.current.findIndex((c) => c.id === selectedId);
    if (i >= 0) virt.scrollToIndex(i, { align: "auto" });
  }, [virt, selectedId, focused]);
}
