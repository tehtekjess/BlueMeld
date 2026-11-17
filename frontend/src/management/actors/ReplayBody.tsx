import type { ReactElement } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { ActorReplayView } from "@shared/replay/ActorReplayView";
import type { ActorReplay } from "@shared/types";
import { Button } from "@shared/ui/Button";
import { QueryState } from "@shared/ui/QueryState";
import { evidenceThumb } from "../data";

interface ReplayBodyProps {
  q: UseQueryResult<ActorReplay>;
  name: string;
  onClose: () => void;
}

/** An actor's replay once loaded; a spinner while it loads, and its load error with Try again and a Close
 * button if it fails. */
export function ReplayBody({ q, name, onClose }: ReplayBodyProps): ReactElement {
  if (!q.data)
    return (
      <div className="loading-page col">
        <QueryState query={q} errorTitle="Could not load the replay" loadingLabel="Preparing the replay…" />
        {q.isError && <Button onClick={onClose}>Close</Button>}
      </div>
    );
  return (
    <ActorReplayView
      replay={q.data}
      title={name}
      onClose={onClose}
      large
      evidenceHref={evidenceThumb}
      investigationHref={(id) => `/management/i/${id}`}
    />
  );
}
