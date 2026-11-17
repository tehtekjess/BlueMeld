// "Join" from deconfliction opens the board with the pasted text in `?paste=`.
import { useEffect, useRef, type RefObject } from "react";
import { useSearchParams } from "react-router-dom";
import type { ComposerHandle } from "../stream/Composer";

/** Moves `?paste=` into the composer: the parameter leaves the URL when the board opens, and the
 * text waits until the composer has mounted (it mounts once the board has loaded). */
export function usePasteHandoff(invId: string, composer: RefObject<ComposerHandle | null>): void {
  const [params, setParams] = useSearchParams();
  const paste = params.get("paste");
  const pending = useRef<string | null>(null);
  // once per board: the URL is read when the board opens, not on every change of it
  const handledFor = useRef<string | null>(null);
  useEffect(() => {
    if (handledFor.current === invId) return;
    handledFor.current = invId;
    if (!paste) return;
    pending.current = paste;
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        n.delete("paste");
        return n;
      },
      { replace: true },
    );
  }, [invId, paste, setParams]);
  useEffect(() => {
    if (pending.current && composer.current) {
      composer.current.focus(pending.current);
      pending.current = null;
    }
  });
}
