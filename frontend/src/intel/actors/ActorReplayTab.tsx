import { useMemo, useState, type ReactElement } from "react";
import { PlayCircle } from "lucide-react";
import { ActorReplayView } from "@shared/replay/ActorReplayView";
import { Button } from "@shared/ui/Button";
import { QueryView } from "@shared/ui/QueryView";
import type { ActorReplay } from "@shared/types";
import { ActorReplayOverlay } from "./ActorReplayOverlay";
import { useActorReplay } from "./data";

/** Steps across the replay's players: one across the COP, or one per enclave. */
function replaySteps(d: ActorReplay | undefined): number {
  if (!d) return 0;
  if (d.mode === "cop") return d.keyframes?.steps.length ?? 0;
  return (d.enclaves ?? []).reduce((n, e) => n + e.keyframes.steps.length, 0);
}

/** How the replay is laid out, for the line above it. */
function replayModeText(d: ActorReplay | undefined): string {
  if (!d) return "";
  if (d.mode === "cop") return "One player across the common operating picture (shared network).";
  return `One player per enclave (separate enclaves): ${(d.enclaves ?? []).length} enclave(s).`;
}

interface ActorReplayTabProps {
  actorId: string;
  name: string;
}

/** The actor replay inline, optionally with versions awaiting a decision, and in full screen. */
export function ActorReplayTab({ actorId, name }: ActorReplayTabProps): ReactElement {
  const [pending, setPending] = useState(false);
  const [play, setPlay] = useState(false);
  const q = useActorReplay(actorId, pending);
  const data = q.data;
  const steps = useMemo(() => replaySteps(data), [data]);
  return (
    <div className="col" style={{ gap: 10 }}>
      <div className="row-wrap">
        <label className="check">
          <input type="checkbox" checked={pending} onChange={(e) => setPending(e.target.checked)} /> Include versions
          awaiting a decision
        </label>
        <span className="muted small">{replayModeText(data)}</span>
        <span className="spacer" />
        <Button icon={<PlayCircle size={14} />} disabled={!steps} onClick={() => setPlay(true)}>
          Full screen
        </Button>
      </div>
      <div className="panel actor-replay-inline">
        <QueryView query={q} errorTitle="Could not load the replay" loadingLabel="Compiling replay…">
          {(replay) => <ActorReplayView replay={replay} title={name} showAnalystText />}
        </QueryView>
      </div>
      {play && data && (
        <ActorReplayOverlay load={() => Promise.resolve(data)} name={name} onClose={() => setPlay(false)} />
      )}
    </div>
  );
}
