import { useEffect, useRef } from "react";

/**
 * Tells the space whether a replay is open (`onReplayChange(open)`), and that it closed when the
 * view unmounts. The space turns its view keys off meanwhile, because they would unmount the replay.
 */
export function useReplayNotice(open: boolean, onReplayChange: ((open: boolean) => void) | undefined): void {
  const notify = useRef(onReplayChange);
  notify.current = onReplayChange;
  useEffect(() => {
    notify.current?.(open);
  }, [open]);
  useEffect(() => {
    const latest = notify;
    return () => latest.current?.(false);
  }, []);
}
