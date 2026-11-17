// The draft replay over the board: the board's events, or one TTP report's.
import type { ReactElement } from "react";
import { evidenceUrl } from "@shared/board/evidence";
import { ReplayPlayer } from "@shared/replay/ReplayPlayer";
import type { Keyframes } from "@shared/types";

export interface ReplayOverlayProps {
  keyframes: Keyframes;
  title: string;
  subtitle: string;
  onClose: () => void;
}

/** The replay player in an overlay; a press outside the player closes it. Shows the analyst
 * text: this is the team's own draft, not a released report. */
export function ReplayOverlay({ keyframes, title, subtitle, onClose }: ReplayOverlayProps): ReactElement {
  return (
    <div
      className="overlay rp-host"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="replay-modal">
        <ReplayPlayer
          keyframes={keyframes}
          title={title}
          subtitle={subtitle}
          onClose={onClose}
          showAnalystText
          evidenceHref={(id) => evidenceUrl(id)}
          bandTitles={{}}
        />
      </div>
    </div>
  );
}
