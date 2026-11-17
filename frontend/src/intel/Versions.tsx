import { useState, type ReactElement } from "react";
import { useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { FileStack } from "lucide-react";
import { useLabels } from "@shared/auth";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { queryFailed } from "@shared/ui/QueryState";
import { Loading } from "@shared/ui/Loading";
import { Tabs } from "@shared/ui/Tabs";
import type { Version } from "@shared/types";
import { ActorSelect } from "./common/ActorSelect";
import { useIsLead, useWorkspaces } from "./common/hooks";
import { PageHead } from "./common/PageHead";
import { RecallModal } from "./common/RecallModal";
import { ReplayOverlay } from "./common/ReplayOverlay";
import { WorkspaceFilter } from "./common/WorkspaceFilter";
import { ik } from "./keys";
import { fetchVersionReplay, useVersions } from "./versions/data";
import { VersionsTable } from "./versions/VersionsTable";

const WORKSPACE_FILTER_WIDTH_PX = 190;

type VTab = "pending" | "accepted" | "returned" | "recalled" | "all";

/** Versions forwarded to Management, by state. */
export function Versions(): ReactElement {
  const labels = useLabels();
  const isLead = useIsLead();
  const qc = useQueryClient();
  const { name: wsName } = useWorkspaces();
  const [tab, setTab] = useState<VTab>("pending");
  const [ws, setWs] = useState("");
  const [actor, setActor] = useState("");
  const q = useVersions(ws, actor);
  const [replay, setReplay] = useState<Version | null>(null);
  const [recall, setRecall] = useState<Version | null>(null);
  const all = q.data ?? [];
  const rows = tab === "all" ? all : all.filter((v) => v.state === tab);
  const count = (s: VTab) => all.filter((v) => v.state === s).length;
  return (
    <div className="page">
      <PageHead
        title="Versions"
        sub={`Immutable snapshots of TTP reports forwarded to ${labels.management}. Recall one that needs correction; ${labels.management} is notified with your reason.`}
      />
      <div style={{ marginBottom: 12 }}>
        <Tabs
          value={tab}
          onChange={setTab}
          tabs={[
            { value: "pending", label: `Awaiting ${labels.management}`, count: count("pending") },
            { value: "accepted", label: "Accepted", count: count("accepted") },
            { value: "returned", label: "Returned", count: count("returned") },
            { value: "recalled", label: "Recalled", count: count("recalled") },
            { value: "all", label: "All", count: all.length },
          ]}
        />
      </div>
      <div className="intel-filters">
        <WorkspaceFilter value={ws} onChange={setWs} widthPx={WORKSPACE_FILTER_WIDTH_PX} />
        <div style={{ width: 220 }}>
          <ActorSelect value={actor} onChange={setActor} placeholder="Any actor" />
        </div>
      </div>
      <div className="panel">
        <VersionList q={q} rows={rows}>
          <VersionsTable rows={rows} isLead={isLead} wsName={wsName} onReplay={setReplay} onRecall={setRecall} />
        </VersionList>
      </div>
      {replay && (
        <ReplayOverlay
          title={`${replay.title} · v${replay.number}`}
          subtitle={wsName(replay.workspace_id)}
          load={() => fetchVersionReplay(replay.id)}
          onClose={() => setReplay(null)}
        />
      )}
      {recall && (
        <RecallModal
          version={recall}
          onClose={() => setRecall(null)}
          onDone={() => {
            void qc.invalidateQueries({ queryKey: ik.all });
          }}
        />
      )}
    </div>
  );
}

interface VersionListProps {
  q: UseQueryResult<Version[]>;
  rows: Version[];
  /** The table, shown once there are rows. */
  children: ReactElement;
}

function VersionList({ q, rows, children }: VersionListProps): ReactElement {
  if (queryFailed(q))
    return <LoadError error={q.error} onRetry={() => q.refetch()} title="Could not load the versions" />;
  if (q.isLoading) return <Loading />;
  if (!rows.length) return <Empty icon={<FileStack size={28} />} title="No versions in this state" />;
  return children;
}
