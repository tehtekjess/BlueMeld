import { useState, type ReactElement } from "react";
import { Button } from "@shared/ui/Button";
import { Seg } from "@shared/ui/Seg";
import { useActorReplay } from "../data";
import { ReplayOverlay } from "../ReplayOverlay";
import { ReplayBody } from "./ReplayBody";

interface ActorReplayProps {
  actorId: string;
  name: string;
  onClose: () => void;
}

/** Full-screen replay of everything an actor did, with or without the reports awaiting a decision. */
export function ActorReplay({ actorId, name, onClose }: ActorReplayProps): ReactElement {
  const [pending, setPending] = useState<"accepted" | "pending">("accepted");
  const q = useActorReplay(actorId, pending === "pending");
  return (
    <ReplayOverlay label={`Replay of ${name}`} onClose={onClose}>
      <div className="mg-replay-bar">
        <b>{name}</b>
        <Seg
          value={pending}
          onChange={setPending}
          options={[
            { value: "accepted", label: "Accepted reports" },
            { value: "pending", label: "Include awaiting decision" },
          ]}
        />
        <span className="spacer" />
        <Button size="sm" onClick={onClose}>
          Close
        </Button>
      </div>
      <ReplayBody q={q} name={name} onClose={onClose} />
    </ReplayOverlay>
  );
}
