import { useState, type ReactElement } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import type { UseQueryResult } from "@tanstack/react-query";
import { Plus, Skull } from "lucide-react";
import { useLabels } from "@shared/auth";
import { Button } from "@shared/ui/Button";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { queryFailed } from "@shared/ui/QueryState";
import { Loading } from "@shared/ui/Loading";
import { Seg } from "@shared/ui/Seg";
import type { ThreatActor } from "@shared/types";
import { PageHead } from "./common/PageHead";
import { SearchBox } from "./common/SearchBox";
import { useActors, useWorkspaces } from "./common/hooks";
import { ActorCatalogTable } from "./actors/ActorCatalogTable";
import { ActorFormModal } from "./actors/ActorFormModal";
import { MergeActorModal } from "./actors/MergeActorModal";

/** Whether the actor's name, an alias or its ATT&CK group contains the search text. */
function matches(a: ThreatActor, q: string): boolean {
  if (!q.trim()) return true;
  const needle = q.toLowerCase();
  return [a.name, ...a.aliases, a.attack_group_id || ""].some((x) => x.toLowerCase().includes(needle));
}

/** The actor catalog: curated actors and team proposals waiting to be curated or merged. */
export function Actors(): ReactElement {
  const labels = useLabels();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  // "all", "curated" or "proposed"; any other value in the URL matches no actor.
  const show = params.get("show") || "all";
  const actors = useActors();
  const { name: wsName } = useWorkspaces();
  const [q, setQ] = useState("");
  const [creating, setCreating] = useState(false);
  const [merging, setMerging] = useState<ThreatActor | null>(null);
  const all = actors.data ?? [];
  const rows = all.filter((a) => (show === "all" || a.curation === show) && matches(a, q));
  return (
    <div className="page">
      <PageHead
        title="Threat actors"
        sub={`The organization's actor catalog. Teams attribute TTP reports to these, or propose new actors that only their ${labels.workspace.toLowerCase() || "workspace"} and the ${labels.intel_cell} see until you curate them.`}
      >
        <Button variant="primary" icon={<Plus size={15} />} onClick={() => setCreating(true)}>
          New actor
        </Button>
      </PageHead>
      <div className="intel-filters">
        <Seg
          value={show}
          onChange={(v) => setParams(v === "all" ? {} : { show: v })}
          options={[
            { value: "all", label: `All (${all.length})` },
            { value: "curated", label: `Catalog (${all.filter((a) => a.curation === "curated").length})` },
            { value: "proposed", label: `Proposed (${all.filter((a) => a.curation === "proposed").length})` },
          ]}
        />
        <SearchBox value={q} onChange={setQ} placeholder="Name, alias, ATT&CK group" />
      </div>
      <div className="panel">
        <CatalogBody actors={actors} rows={rows} wsName={wsName} onMerge={setMerging} />
      </div>
      {creating && <ActorFormModal onClose={() => setCreating(false)} onSaved={(a) => navigate(`/actors/${a.id}`)} />}
      {merging && (
        <MergeActorModal
          actor={merging}
          onClose={() => setMerging(null)}
          onDone={(into) => navigate(`/actors/${into}`)}
        />
      )}
    </div>
  );
}

interface CatalogBodyProps {
  actors: UseQueryResult<ThreatActor[]>;
  /** The actors that pass the filters. */
  rows: ThreatActor[];
  wsName: (id: string | null) => string;
  onMerge: (a: ThreatActor) => void;
}

/** The catalog's table, or why there is none: a load error, loading, or nothing matching. */
function CatalogBody({ actors, rows, wsName, onMerge }: CatalogBodyProps): ReactElement {
  if (queryFailed(actors))
    return <LoadError error={actors.error} onRetry={() => actors.refetch()} title="Could not load the threat actors" />;
  if (actors.isLoading) return <Loading />;
  if (!rows.length) return <Empty icon={<Skull size={28} />} title="No actors match" />;
  return <ActorCatalogTable rows={rows} wsName={wsName} onMerge={onMerge} />;
}
