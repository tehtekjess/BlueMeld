import { useEffect, useRef, useState, type ReactElement } from "react";
import { errorText } from "@shared/api";
import { ActorReplayView } from "@shared/replay/ActorReplayView";
import type { ActorReplay } from "@shared/types";
import { PlayerOverlay } from "../common/PlayerOverlay";
import { ReplayLoading } from "../common/ReplayLoading";

interface ActorReplayOverlayProps {
  /** Fetches the replay; called once, when the overlay opens. */
  load: () => Promise<ActorReplay>;
  name: string;
  onClose: () => void;
}

/** Full-screen play mode for an actor replay (per enclave or across the COP). */
export function ActorReplayOverlay({ load, name, onClose }: ActorReplayOverlayProps): ReactElement {
  const [doc, setDoc] = useState<ActorReplay | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const loadOnOpen = useRef(load);
  useEffect(() => {
    loadOnOpen.current().then(setDoc, (e: unknown) => setErr(errorText(e)));
  }, []);
  return (
    <PlayerOverlay label={`Replay: ${name}`} onClose={onClose}>
      {doc ? (
        <div className="actor-replay-host">
          <ActorReplayView replay={doc} title={name} onClose={onClose} showAnalystText />
        </div>
      ) : (
        <ReplayLoading error={err} onClose={onClose} />
      )}
    </PlayerOverlay>
  );
}
