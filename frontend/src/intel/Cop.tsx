import { useState, type ReactElement } from "react";
import { useSearchParams } from "react-router-dom";
import type { UseQueryResult } from "@tanstack/react-query";
import { FileUp, Send } from "lucide-react";
import { useLabels } from "@shared/auth";
import { Button } from "@shared/ui/Button";
import { LoadError } from "@shared/ui/LoadError";
import { queryFailed } from "@shared/ui/QueryState";
import { QueryView } from "@shared/ui/QueryView";
import { Tabs } from "@shared/ui/Tabs";
import type { CopLinkCandidate, MapData } from "@shared/types";
import { PageHead } from "./common/PageHead";
import { useIsLead } from "./common/hooks";
import { BuildModal } from "./cop/BuildModal";
import { CopMap } from "./cop/CopMap";
import { CopSystems } from "./cop/CopSystems";
import { useCopLinkCandidates, useCopMap, usePendingUploads } from "./cop/data";
import { DiagramReview } from "./cop/DiagramReview";
import { LinkCandidates } from "./cop/LinkCandidates";
import { NetworkModelNote } from "./cop/NetworkModelNote";
import { PendingUploads } from "./cop/PendingUploads";
import { ReleaseModal } from "./cop/ReleaseModal";
import { Releases } from "./cop/Releases";

type CopTab = "map" | "systems" | "links" | "releases";

/** The Intel cell's COP workbench: the common operating picture across teams, its systems, the
 * links from each team's systems into it, and releases to the teams. */
export function Cop(): ReactElement {
  const isLead = useIsLead();
  const [params, setParams] = useSearchParams();
  const tab = (params.get("tab") || "map") as CopTab;
  const map = useCopMap();
  const cands = useCopLinkCandidates();
  const [modal, setModal] = useState<null | "build" | "release">(null);
  const uploads = usePendingUploads();
  const [review, setReview] = useState<string | null>(null);
  const model = map.data?.network_model;
  return (
    <div className="page page-wide">
      <CopHead isLead={isLead} onBuild={() => setModal("build")} onRelease={() => setModal("release")} />
      {model && <NetworkModelNote model={model} />}
      {uploads.ids.length > 0 && <PendingUploads ids={uploads.ids} onReview={setReview} onForget={uploads.forget} />}
      <CopTabs tab={tab} onChange={(v) => setParams(v === "map" ? {} : { tab: v })} map={map} cands={cands} />
      <CopTabPanel tab={tab} map={map} cands={cands} onNewRelease={isLead ? () => setModal("release") : undefined} />
      {modal === "build" && (
        <BuildModal
          onClose={() => setModal(null)}
          onDiagram={(u) => {
            uploads.remember(u.id);
            if (u.status === "proposal_ready") setReview(u.id);
          }}
        />
      )}
      {review && (
        <DiagramReview
          id={review}
          onClose={() => setReview(null)}
          onFinished={() => {
            uploads.forget(review);
            setReview(null);
          }}
        />
      )}
      {modal === "release" && (
        <ReleaseModal onClose={() => setModal(null)} onDone={() => setParams({ tab: "releases" })} />
      )}
    </div>
  );
}

interface CopHeadProps {
  isLead: boolean;
  onBuild: () => void;
  onRelease: () => void;
}

function CopHead({ isLead, onBuild, onRelease }: CopHeadProps): ReactElement {
  const labels = useLabels();
  return (
    <PageHead
      title="Common operating picture"
      sub={`What the ${labels.intel_cell} knows about the whole exercise network, built from a CMDB, curated from the teams' discoveries, and released to ${labels.workspaces.toLowerCase() || "workspaces"} by layer.`}
    >
      <div className="row-wrap">
        <Button icon={<FileUp size={15} />} onClick={onBuild}>
          Build from a CSV or diagram
        </Button>
        {isLead && (
          <Button variant="primary" icon={<Send size={15} />} onClick={onRelease}>
            New release
          </Button>
        )}
      </div>
    </PageHead>
  );
}

interface CopTabsProps {
  tab: CopTab;
  onChange: (tab: CopTab) => void;
  /** The map and the link candidates, for the tabs' counts. */
  map: UseQueryResult<MapData>;
  cands: UseQueryResult<CopLinkCandidate[]>;
}

function CopTabs({ tab, onChange, map, cands }: CopTabsProps): ReactElement {
  return (
    <div style={{ marginBottom: 12 }}>
      <Tabs
        value={tab}
        onChange={onChange}
        tabs={[
          { value: "map", label: "Map" },
          { value: "systems", label: "COP systems", count: map.data?.nodes.length },
          { value: "links", label: "Link candidates", count: cands.data?.length },
          { value: "releases", label: "Releases" },
        ]}
      />
    </div>
  );
}

interface CopTabPanelProps {
  tab: CopTab;
  map: UseQueryResult<MapData>;
  cands: UseQueryResult<CopLinkCandidate[]>;
  /** Opens the release dialog; the Intel lead only. */
  onNewRelease?: () => void;
}

/** The open tab's content; nothing for a tab the page doesn't know. */
function CopTabPanel({ tab, map, cands, onNewRelease }: CopTabPanelProps): ReactElement | null {
  switch (tab) {
    case "map":
      return (
        <QueryView query={map} errorTitle="Could not load the COP">
          {(data) => <CopMap map={data} />}
        </QueryView>
      );
    case "systems":
      return <CopSystems />;
    case "links":
      if (queryFailed(cands))
        return (
          <LoadError error={cands.error} onRetry={() => cands.refetch()} title="Could not load the link candidates" />
        );
      return <LinkCandidates rows={cands.data} loading={cands.isLoading} model={map.data?.network_model} />;
    case "releases":
      return <Releases onNew={onNewRelease} />;
    default:
      return null;
  }
}
