import type { ReactElement } from "react";
import { ReplayPlayer } from "@shared/replay/ReplayPlayer";
import { Button } from "@shared/ui/Button";
import { Empty } from "@shared/ui/Empty";
import { boardHref, evidenceHref } from "../../data";
import type { CampaignReplay } from "./useChartActions";

/** A campaign's draft replay over the chart, or a note when its boards have no events yet. */
export function CampaignReplayOverlay({
  wsId,
  replay,
  onClose,
}: {
  wsId: string;
  replay: CampaignReplay;
  onClose: () => void;
}): ReactElement {
  return (
    <div className="lc-replay">
      {replay.kf.steps.length ? (
        <ReplayPlayer
          keyframes={replay.kf}
          title={replay.title}
          subtitle="Draft replay of this campaign's boards; includes in-progress events"
          onClose={onClose}
          showAnalystText
          evidenceHref={evidenceHref}
          investigationHref={(id) => boardHref(wsId, id)}
        />
      ) : (
        <Empty title="No events to replay yet">
          <Button onClick={onClose}>Back to the chart</Button>
        </Empty>
      )}
    </div>
  );
}
