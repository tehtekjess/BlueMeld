import { useMemo, useState, type ReactElement } from "react";
import { useNavigate } from "react-router-dom";
import { Plus } from "lucide-react";
import { useLabels } from "@shared/auth";
import { withArticle } from "@shared/format";
import type { Investigation } from "@shared/types";
import { Button } from "@shared/ui/Button";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import { useInvestigations } from "../data";
import { InvestigationRow } from "./list/InvestigationRow";
import { ListFilterBar } from "./list/ListFilterBar";
import { filterInvestigations, statusCounts, type ListFilterValues } from "./list/listFilters";
import { useInvestigationsByValue } from "./list/useInvestigationsByValue";
import { TeamRequirements } from "./TeamRequirements";

const NO_FILTERS: ListFilterValues = { status: "", text: "", technique: "", from: "", to: "" };

interface NoBoardsProps {
  /** Boards exist, but the filters hide them all. */
  filtered: boolean;
  /** The organization's word for investigations, lower case. */
  nouns: string;
  /** The same word for one. */
  noun: string;
  onNew: () => void;
}

/** No boards: what a board is for and Start an investigation, or, when the filters hide every board, how to
 * open one. */
function NoBoards({ filtered, nouns, noun, onNew }: NoBoardsProps): ReactElement {
  if (filtered)
    return (
      <Empty title="Nothing matches these filters">Press N to open one from an observation or a hypothesis.</Empty>
    );
  return (
    <Empty
      title={`No ${nouns} yet`}
      action={
        <Button variant="primary" icon={<Plus size={15} />} onClick={onNew} kbd="N">
          Start {withArticle(noun)}
        </Button>
      }
    >
      Each {noun} is a board where the team collects what it finds, builds a timeline, and reports the techniques it
      sees. Start one from an alert, an observation or a hypothesis.
    </Empty>
  );
}

/** The team's investigations as a filterable table; with none, Start an investigation calls `onNew`. */
export function ListView({ wsId, onNew }: { wsId: string; onNew: () => void }): ReactElement {
  const q = useInvestigations(wsId);
  const nav = useNavigate();
  const labels = useLabels();
  const [filters, setFilters] = useState<ListFilterValues>(NO_FILTERS);
  const [host, setHost] = useState("");
  const rows = useMemo(() => filterInvestigations(q.data ?? [], filters), [q.data, filters]);
  // observables are not in the row: the server filters by value (the rows stay while it answers)
  const hostQ = useInvestigationsByValue(wsId, host);
  const ids = hostQ.ids;
  const shown = ids ? rows.filter((r) => ids.has(r.id)) : rows;
  const counts = useMemo(() => statusCounts(q.data ?? []), [q.data]);
  const nouns = (labels.investigations || "investigations").toLowerCase();

  return (
    <div className="page list-page">
      <TeamRequirements wsId={wsId} />
      <ListFilterBar
        filters={filters}
        setFilter={(key, value) => setFilters((f) => ({ ...f, [key]: value }))}
        counts={counts}
        host={host}
        setHost={setHost}
        hostLoading={hostQ.loading}
      />
      {!!hostQ.error && (
        <LoadError
          error={hostQ.error}
          title="Could not filter by that observable"
          onRetry={() => void hostQ.refetch()}
        />
      )}
      <ListBody
        q={q}
        shown={shown}
        nouns={nouns}
        title={labels.investigation || "Investigation"}
        onOpen={(id) => {
          void nav(`/w/${wsId}/i/${id}`);
        }}
        onNew={onNew}
      />
    </div>
  );
}

function ListBody({
  q,
  shown,
  nouns,
  title,
  onOpen,
  onNew,
}: {
  q: ReturnType<typeof useInvestigations>;
  shown: readonly Investigation[];
  /** The organization's word for investigations, lower case. */
  nouns: string;
  /** The same word as the column title. */
  title: string;
  onOpen: (id: string) => void;
  onNew: () => void;
}): ReactElement {
  if (q.isLoading) return <Loading />;
  if (q.error && !q.data)
    return <LoadError error={q.error} onRetry={() => q.refetch()} title={`Could not load the ${nouns}`} />;
  if (!shown.length)
    return <NoBoards filtered={!!q.data?.length} nouns={nouns} noun={title.toLowerCase()} onNew={onNew} />;
  return (
    <div className="panel list-panel">
      <table className="table inv-table">
        <thead>
          <tr>
            <th style={{ width: 60 }}>#</th>
            <th>{title}</th>
            <th>Status</th>
            <th>TTP reports</th>
            <th className="hide-sm">Observables</th>
            <th className="hide-sm">Events</th>
            <th className="hide-sm">Members</th>
            <th>Activity</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((i) => (
            <InvestigationRow key={i.id} i={i} onOpen={() => onOpen(i.id)} />
          ))}
        </tbody>
      </table>
    </div>
  );
}
