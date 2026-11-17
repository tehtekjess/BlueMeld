import { useEffect, useRef, useState, type ReactElement } from "react";
import { ReplayPlayer } from "@shared/replay/ReplayPlayer";
import { Button } from "@shared/ui/Button";
import type { Keyframes } from "@shared/types";
import { PlayerOverlay } from "./PlayerOverlay";
import { ReplayLoading } from "./ReplayLoading";

interface ReplayOverlayProps {
  /** Fetches the keyframes; called once, when the overlay opens. */
  load: () => Promise<Keyframes>;
  title: string;
  subtitle?: string;
  onClose: () => void;
}

/** Play mode for one keyframe document. */
export function ReplayOverlay({ load, title, subtitle, onClose }: ReplayOverlayProps): ReactElement {
  const [kf, setKf] = useState<Keyframes | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const loadOnOpen = useRef(load);
  useEffect(() => {
    loadOnOpen.current().then(setKf, (e: unknown) => setErr(failureText(e)));
  }, []);
  return (
    <PlayerOverlay label={`Replay: ${title}`} onClose={onClose}>
      {kf ? (
        <KeyframesPlayer kf={kf} title={title} subtitle={subtitle} onClose={onClose} />
      ) : (
        <ReplayLoading error={err} onClose={onClose} />
      )}
    </PlayerOverlay>
  );
}

interface KeyframesPlayerProps {
  kf: Keyframes;
  title: string;
  subtitle?: string;
  onClose: () => void;
}

function KeyframesPlayer({ kf, title, subtitle, onClose }: KeyframesPlayerProps): ReactElement {
  if (!kf.steps.length)
    return (
      <div className="loading-page col">
        <div>No events to replay yet.</div>
        <Button onClick={onClose}>Close</Button>
      </div>
    );
  return (
    <ReplayPlayer
      keyframes={kf}
      title={title}
      subtitle={subtitle}
      onClose={onClose}
      showAnalystText
      evidenceHref={(id) => `/v1/evidence/${id}/download?inline=true`}
    />
  );
}

/** The error's message, or the rejected value itself when it has none. */
function failureText(e: unknown): string {
  const message: unknown = typeof e === "object" && e !== null && "message" in e ? e.message : undefined;
  return String(message || e);
}
