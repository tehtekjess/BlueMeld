import type { ReactElement } from "react";
import { Play } from "lucide-react";
import { useLabels } from "@shared/auth";
import "@shared/map/map.css";
import type { MapNode } from "@shared/types";
import { Button } from "@shared/ui/Button";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import { MapDialogs } from "./networkmap/MapDialogs";
import { MapStage } from "./networkmap/MapStage";
import { useNetworkMap } from "./networkmap/useNetworkMap";
import { WorkspaceReplay } from "./networkmap/WorkspaceReplay";

/** The workspace network map: systems by band and subnet (VMs inside their host's frame),
 * TTP report lines coloured by threat actor, and the hunters' events layer. */
export function NetworkMapView({
  wsId,
  onReplayChange,
}: {
  wsId: string;
  onReplayChange?: (open: boolean) => void;
}): ReactElement {
  const state = useNetworkMap(wsId, onReplayChange);
  const labels = useLabels();
  const { map, selection } = state;
  if (map.isLoading) return <Loading />;
  if (map.error && !map.data)
    return <LoadError error={map.error} onRetry={() => map.refetch()} title="Could not load the network map" />;
  if (state.replay) return <WorkspaceReplay wsId={wsId} onClose={() => state.setReplay(false)} />;
  const nodeById = new Map((map.data?.nodes ?? []).map((n) => [n.id, n]));
  const selectedNodes = selection.selected.map((id) => nodeById.get(id)).filter((n): n is MapNode => !!n);

  return (
    <div className="nmv">
      <MapStage
        wsId={wsId}
        state={state}
        selectedNodes={selectedNodes}
        management={labels.management || "Management"}
      />
      <div className="replay-bar">
        <Button variant="primary" icon={<Play size={15} />} onClick={() => state.setReplay(true)}>
          Replay
        </Button>
        <span className="muted small">
          Watch the events on this map in order: one board, a campaign, or this{" "}
          {labels.workspace.toLowerCase() || "workspace"} over a date range.
        </span>
      </div>
      <MapDialogs
        wsId={wsId}
        dialogs={state.dialogs}
        invs={state.invs.data ?? []}
        nodes={nodeById}
        onMerged={() => selection.setSelected([])}
      />
    </div>
  );
}
