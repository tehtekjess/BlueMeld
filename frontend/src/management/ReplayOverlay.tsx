import { useEffect, useRef, type ReactElement, type ReactNode } from "react";
import { useEscapeLayer } from "@shared/ui/escapeLayer";

interface ReplayOverlayProps {
  children: ReactNode;
  /** Closes the replay: Escape does, also while it loads, fails or has nothing to play. */
  onClose: () => void;
  label?: string;
}

/** Full-screen layer for replays; locks page scroll while open. It is an escape layer: Escape closes
 * it, except in presentation mode, where the browser's Escape leaves full screen instead. */
export function ReplayOverlay({ children, onClose, label = "Replay" }: ReplayOverlayProps): ReactElement {
  const ref = useRef<HTMLDivElement | null>(null);
  useEscapeLayer(() => {
    if (!document.fullscreenElement && !ref.current?.querySelector(".rp-present")) onClose();
  });
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);
  return (
    <div className="mg-replay" role="dialog" aria-modal="true" aria-label={label} ref={ref}>
      {children}
    </div>
  );
}
