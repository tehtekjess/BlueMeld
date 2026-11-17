import type { ReactElement, ReactNode } from "react";
import { createPortal } from "react-dom";
import { useEscapeLayer } from "@shared/ui/escapeLayer";

interface PlayerOverlayProps {
  /** The dialog's accessible name. */
  label: string;
  onClose: () => void;
  children: ReactNode;
}

/** A near-fullscreen overlay for players (version replays, actor replays). Esc closes it
 * unless a player is in presentation mode. It is an escape layer, so over a dialog (a brief
 * version's replay) Escape closes the replay first and the dialog only on the next press. */
export function PlayerOverlay({ label, onClose, children }: PlayerOverlayProps): ReactElement {
  useEscapeLayer(() => {
    if (!document.fullscreenElement) onClose();
  });
  return createPortal(
    <div
      className="overlay rp-host intel-replay-overlay"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="intel-replay-box" role="dialog" aria-modal="true" aria-label={label}>
        {children}
      </div>
    </div>,
    document.body,
  );
}
