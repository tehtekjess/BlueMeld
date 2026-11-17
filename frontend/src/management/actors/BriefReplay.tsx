import type { ReactElement } from "react";
import { Button } from "@shared/ui/Button";
import { useBriefReplay } from "../data";
import { ReplayOverlay } from "../ReplayOverlay";
import { ReplayBody } from "./ReplayBody";

interface BriefReplayProps {
  id: string;
  name: string;
  version: number;
  onClose: () => void;
}

/** Full-screen replay of a brief's reports, frozen as published. */
export function BriefReplay({ id, name, version, onClose }: BriefReplayProps): ReactElement {
  const q = useBriefReplay(id);
  return (
    <ReplayOverlay label={`Replay of brief v${version}`} onClose={onClose}>
      <div className="mg-replay-bar">
        <b>
          {name} · brief v{version}
        </b>
        <span className="muted small">as published</span>
        <span className="spacer" />
        <Button size="sm" onClick={onClose}>
          Close
        </Button>
      </div>
      <ReplayBody q={q} name={name} onClose={onClose} />
    </ReplayOverlay>
  );
}
