import { useLayoutEffect } from "react";

/** Give the focus back, when a dialog or a drawer closes, to what had it when it opened: the button that opened it,
 * usually. Only when the focus would otherwise be lost (still in the layer, or on the page itself), and only to
 * something still on the page: a caller that moved the focus on purpose keeps it there. */
export function useFocusBack(layer: { current: HTMLElement | null }): void {
  useLayoutEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const box = layer.current;
    return () => {
      const now = document.activeElement;
      const lost = !now || now === document.body || (box?.contains(now) ?? false);
      if (lost && opener?.isConnected) opener.focus();
    };
  }, [layer]);
}
