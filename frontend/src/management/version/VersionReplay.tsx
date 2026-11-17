import type { ReactElement } from "react";
import { useQuery } from "@tanstack/react-query";
import { ReplayPlayer } from "@shared/replay/ReplayPlayer";
import type { VersionDetail } from "@shared/types";
import { Button } from "@shared/ui/Button";
import { QueryState } from "@shared/ui/QueryState";
import { evidenceThumb, fetchReplay } from "../data";
import { plainTitle } from "../titles";

/** The version's replay on the team's network map; it is frozen, so it is fetched once. */
export function VersionReplay({ v, onClose }: { v: VersionDetail; onClose: () => void }): ReactElement {
  const q = useQuery({
    queryKey: ["mgmt", "replay", v.id],
    queryFn: () => fetchReplay(v.id),
    staleTime: Infinity,
  });
  if (!q.data)
    return (
      <div className="loading-page col">
        <QueryState query={q} errorTitle="Could not load the replay" loadingLabel="Preparing the replay…" />
        {q.isError && <Button onClick={onClose}>Close</Button>}
      </div>
    );
  return (
    <ReplayPlayer
      keyframes={q.data}
      title={`${v.key} ${v.technique?.name || plainTitle(v)}`}
      subtitle={`${v.workspace_name || ""} · version ${v.number}`}
      onClose={onClose}
      large
      evidenceHref={evidenceThumb}
      investigationHref={(id) => (v.investigations.some((i) => i.id === id) ? `/management/i/${id}` : null)}
    />
  );
}
