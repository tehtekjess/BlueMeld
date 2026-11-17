// The Environment page: what the team knows about the network it defends (systems, subnets,
// services, trusts, baselines), the uploads that build it, and the COP releases delivered to it.
import { useState, type ReactElement } from "react";
import { useParams } from "react-router-dom";
import { useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { api } from "@shared/api";
import { useLabels, useMe } from "@shared/auth";
import { Confirm } from "@shared/ui/Confirm";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import { Tabs } from "@shared/ui/Tabs";
import type { MergeSuggestion, System, WorkspaceRelease } from "@shared/types";
import { qk, useCopReleases, useInvalidateSystems, useMergeSuggestions, useSystems } from "../data";
import { CopReleaseList } from "../cop/CopReleaseList";
import { needsImport } from "../cop/releases";
import { useSystemPanel } from "../systems/context";
import { EnvironmentHeader } from "./EnvironmentHeader";
import { EnvListPanel } from "./EnvListPanel";
import { SINGULAR, type ListKind, type Tab } from "./fields";
import { ProposalReview } from "./ProposalReview";
import { RowForm } from "./RowForm";
import { SystemsTable } from "./SystemsTable";
import type { Environment, EnvRow } from "./types";
import { UploadsTable } from "./UploadsTable";
import { isDiagramFile, useCloudDiagramWarning } from "@shared/map/cloudDiagram";
import { useEnvironmentImports } from "./useEnvironmentImports";

/** The workspace's environment; the systems, duplicates, and COP releases load alongside it. */
export function EnvironmentPage(): ReactElement {
  const { wsId = "" } = useParams();
  const q = useQuery({
    queryKey: qk.env(wsId),
    queryFn: () => api.get<Environment>(`/workspaces/${wsId}/environment`),
  });
  const systems = useSystems(wsId);
  const dupes = useMergeSuggestions(wsId);
  const releases = useCopReleases(wsId);
  if (q.error && !q.data)
    return <LoadError error={q.error} onRetry={() => q.refetch()} title="Could not load the environment" />;
  if (q.isLoading || !q.data) return <Loading />;
  return <EnvironmentView wsId={wsId} env={q.data} systems={systems} dupes={dupes} releases={releases} />;
}

interface EnvironmentViewProps {
  wsId: string;
  env: Environment;
  systems: UseQueryResult<System[]>;
  dupes: UseQueryResult<MergeSuggestion[]>;
  releases: UseQueryResult<WorkspaceRelease[]>;
}

/** The tabs: systems, the four lists, uploads, and COP releases (with how many need importing). */
function envTabs(env: Environment, systemCount: number, releases: WorkspaceRelease[] | undefined) {
  const pendingCop = (releases ?? []).filter(needsImport).length;
  const tabs: { value: Tab; label: string; count?: number }[] = [
    { value: "systems", label: "Systems", count: systemCount },
    { value: "subnets", label: "Subnets", count: env.subnets.length },
    { value: "services", label: "Services", count: env.services.length },
    { value: "trusts", label: "Trusts", count: env.trusts.length },
    { value: "baselines", label: "Baselines", count: env.baselines.length },
    { value: "uploads", label: "Uploads", count: env.uploads.length },
    {
      value: "cop",
      label: pendingCop ? `COP releases · ${pendingCop} to import` : "COP releases",
      count: pendingCop ? undefined : releases?.length,
    },
  ];
  return tabs;
}

/** Reload the environment and everything that shows systems; settles once they have reloaded. */
function useRefreshEnvironment(wsId: string): () => Promise<void> {
  const qc = useQueryClient();
  const invalidateSystems = useInvalidateSystems(wsId);
  return async () => {
    await Promise.all([qc.invalidateQueries({ queryKey: qk.env(wsId) }), invalidateSystems()]);
  };
}

function EnvironmentView({ wsId, env, systems, dupes, releases }: EnvironmentViewProps): ReactElement {
  const labels = useLabels();
  const me = useMe();
  const refresh = useRefreshEnvironment(wsId);
  const [tab, setTab] = useState<Tab>("systems");
  const [editing, setEditing] = useState<{ kind: ListKind; row: EnvRow | null } | null>(null);
  const [deleting, setDeleting] = useState<{ kind: ListKind; row: EnvRow } | null>(null);
  const [review, setReview] = useState<string | null>(null);
  const imports = useEnvironmentImports({
    wsId,
    refresh: () => void refresh(),
    onUploaded: () => setTab("uploads"),
    onReview: setReview,
  });
  const warning = useCloudDiagramWarning();
  const sysList = systems.data ?? env.systems;
  return (
    <div className="page env-page">
      {/* with the model policy off only a CSV can be read, so say so before anyone picks a diagram */}
      <EnvironmentHeader
        noModel={me.org.model_policy === "off"}
        onCsv={imports.importCsv}
        onUpload={(f) => imports.uploadFile(f)}
        onOrgMap={(f) => warning.guard(isDiagramFile(f), () => imports.uploadFile(f, true))}
      />
      {warning.dialog}
      <Tabs<Tab> value={tab} onChange={setTab} tabs={envTabs(env, sysList.length, releases.data)} />
      <div className="panel env-panel">
        <EnvPanel
          tab={tab}
          wsId={wsId}
          env={env}
          systems={sysList}
          systemsLoading={systems.isLoading}
          dupeCount={dupes.data?.length ?? 0}
          onEdit={(kind, row) => setEditing({ kind, row })}
          onDelete={(kind, row) => setDeleting({ kind, row })}
          onReview={setReview}
          refresh={refresh}
        />
      </div>
      {editing && (
        <RowForm
          wsId={wsId}
          kind={editing.kind}
          row={editing.row}
          systems={sysList}
          onClose={() => setEditing(null)}
          onSaved={refresh}
        />
      )}
      {deleting && (
        <Confirm
          title={`Delete this ${SINGULAR[deleting.kind]}?`}
          body={
            deleting.kind === "subnets"
              ? "Systems are re-banded from the subnets that remain."
              : "It is removed from the environment and the map."
          }
          danger
          confirmLabel="Delete"
          onConfirm={async () => {
            await api.del(`/workspaces/${wsId}/environment/${deleting.kind}/${deleting.row.id}`);
            await refresh();
          }}
          onClose={() => setDeleting(null)}
        />
      )}
      {review && (
        <ProposalReview
          uploadId={review}
          onClose={() => setReview(null)}
          onDone={refresh}
          workspaceLabel={labels.workspace || "workspace"}
        />
      )}
    </div>
  );
}

interface EnvPanelProps {
  tab: Tab;
  wsId: string;
  env: Environment;
  systems: System[];
  systemsLoading: boolean;
  dupeCount: number;
  onEdit: (kind: ListKind, row: EnvRow | null) => void;
  onDelete: (kind: ListKind, row: EnvRow) => void;
  onReview: (uploadId: string) => void;
  /** Reload the environment; settles once it has reloaded. */
  refresh: () => Promise<void>;
}

/** The open tab's content. */
function EnvPanel({ tab, wsId, env, systems, systemsLoading, dupeCount, ...on }: EnvPanelProps): ReactElement {
  const panel = useSystemPanel();
  if (tab === "systems")
    return (
      <SystemsTable
        wsId={wsId}
        systems={systems}
        loading={systemsLoading}
        dupeCount={dupeCount}
        onOpen={panel.open}
        onAdd={() => panel.create()}
      />
    );
  if (tab === "cop") return <CopReleaseList wsId={wsId} />;
  if (tab === "uploads") return <UploadsTable uploads={env.uploads} onReview={on.onReview} refresh={on.refresh} />;
  return (
    <EnvListPanel
      kind={tab}
      rows={env[tab]}
      systems={systems}
      onEdit={(row) => on.onEdit(tab, row)}
      onDelete={(row) => on.onDelete(tab, row)}
    />
  );
}
