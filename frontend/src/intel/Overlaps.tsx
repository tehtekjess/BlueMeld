import { useState, type ReactElement } from "react";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { GitCompareArrows } from "lucide-react";
import { api } from "@shared/api";
import { useLabels } from "@shared/auth";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { queryFailed } from "@shared/ui/QueryState";
import { Loading } from "@shared/ui/Loading";
import { Seg } from "@shared/ui/Seg";
import type { Overlap } from "@shared/types";
import { PageHead } from "./common/PageHead";
import { SearchBox } from "./common/SearchBox";
import { ik } from "./keys";
import { NoteModal } from "./overlaps/NoteModal";
import { OverlapCard } from "./overlaps/OverlapCard";

/** Values on boards in two or more workspaces. Teams never see each other's work; the Intel
 * cell passes overlaps on by hand, without naming the other team. */
export function Overlaps(): ReactElement {
  const labels = useLabels();
  const q = useQuery({ queryKey: ik.overlaps, queryFn: () => api.get<Overlap[]>("/intel/overlaps") });
  const [only, setOnly] = useState<"all" | "ioc">("all");
  const [search, setSearch] = useState("");
  const [note, setNote] = useState<Overlap | null>(null);
  const all = q.data ?? [];
  const rows = all.filter(
    (o) => (only === "all" || o.ioc) && (!search.trim() || o.value.toLowerCase().includes(search.toLowerCase())),
  );
  return (
    <div className="page">
      <PageHead
        title="Overlaps"
        sub={`The same system identifier or IOC on boards in more than one ${labels.workspace.toLowerCase() || "workspace"}. Teams never see each other's boards; pass an overlap on with a note that does not name the other team.`}
      />
      <div className="intel-filters">
        <Seg
          value={only}
          onChange={setOnly}
          options={[
            { value: "all", label: `All (${all.length})` },
            { value: "ioc", label: `IOCs (${all.filter((o) => o.ioc).length})` },
          ]}
        />
        <SearchBox value={search} onChange={setSearch} placeholder="Value" />
      </div>
      <OverlapList q={q} rows={rows} onPassOn={setNote} />
      {note && <NoteModal o={note} onClose={() => setNote(null)} />}
    </div>
  );
}

interface OverlapListProps {
  q: UseQueryResult<Overlap[]>;
  rows: Overlap[];
  onPassOn: (o: Overlap) => void;
}

function OverlapList({ q, rows, onPassOn }: OverlapListProps): ReactElement {
  if (queryFailed(q))
    return <LoadError error={q.error} onRetry={() => q.refetch()} title="Could not load the overlaps" />;
  if (q.isLoading) return <Loading />;
  if (!rows.length)
    return (
      <div className="panel">
        <Empty icon={<GitCompareArrows size={28} />} title="No overlaps across teams">
          Values imported from the COP by every team do not count; two teams must have them on a board.
        </Empty>
      </div>
    );
  return (
    <div className="col" style={{ gap: 10 }}>
      {rows.map((o) => (
        <OverlapCard key={`${o.type}:${o.value}`} o={o} onPassOn={() => onPassOn(o)} />
      ))}
    </div>
  );
}
