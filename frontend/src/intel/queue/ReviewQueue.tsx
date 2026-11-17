import { useMemo, useState, type ReactElement, type ReactNode } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { Inbox } from "lucide-react";
import { useLabels } from "@shared/auth";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { queryFailed } from "@shared/ui/QueryState";
import { Loading } from "@shared/ui/Loading";
import { Seg } from "@shared/ui/Seg";
import type { IntelTTPRow } from "@shared/types";
import { SearchBox } from "../common/SearchBox";
import { useReviewQueue } from "../data";
import { filterQueue, groupQueue, QUEUE_MATCH, type GroupBy, type QueueFilter } from "./group";
import { QueueGroups } from "./QueueGroups";
import { WorkspaceFilter } from "../common/WorkspaceFilter";

const WORKSPACE_FILTER_WIDTH_PX = 190;

/** The review queue: reports with the Intel cell (and elsewhere in the pipeline), filtered and
 * grouped by workspace or actor. */
export function ReviewQueue({ initialFilter }: { initialFilter: QueueFilter }): ReactElement {
  const labels = useLabels();
  const [filter, setFilter] = useState<QueueFilter>(initialFilter);
  const [groupBy, setGroupBy] = useState<GroupBy>("workspace");
  const [ws, setWs] = useState("");
  const [q, setQ] = useState("");
  const query = useReviewQueue();
  const rows = useMemo(() => filterQueue(query.data ?? [], filter, ws, q), [query.data, filter, ws, q]);
  const groups = useMemo(() => groupQueue(rows, groupBy), [rows, groupBy]);
  const all = query.data ?? [];
  const count = (f: QueueFilter) => all.filter(QUEUE_MATCH[f]).length;
  return (
    <>
      <div className="intel-filters">
        <Seg
          value={filter}
          onChange={setFilter}
          options={[
            { value: "waiting", label: `Waiting (${count("waiting")})` },
            { value: "held", label: `Held (${count("held")})` },
            { value: "external", label: `External (${count("external")})` },
            { value: "management", label: `${labels.management} (${count("management")})` },
            { value: "all", label: `All (${all.length})` },
          ]}
        />
        <WorkspaceFilter value={ws} onChange={setWs} widthPx={WORKSPACE_FILTER_WIDTH_PX} />
        <SearchBox value={q} onChange={setQ} placeholder="Key, title, technique, actor" />
        <span className="spacer" />
        <span className="muted small">Group by</span>
        <Seg
          value={groupBy}
          onChange={setGroupBy}
          options={[
            { value: "workspace", label: labels.workspace || "Workspace" },
            { value: "actor", label: "Actor" },
          ]}
        />
      </div>
      <QueueBody query={query} rows={rows}>
        <QueueGroups groups={groups} groupBy={groupBy} />
      </QueueBody>
    </>
  );
}

interface QueueBodyProps {
  query: UseQueryResult<IntelTTPRow[]>;
  rows: IntelTTPRow[];
  /** The grouped rows, shown once there are some. */
  children: ReactNode;
}

function QueueBody({ query, rows, children }: QueueBodyProps): ReactElement {
  if (queryFailed(query))
    return <LoadError error={query.error} onRetry={() => query.refetch()} title="Could not load the review queue" />;
  if (query.isLoading) return <Loading />;
  if (!rows.length)
    return (
      <div className="panel">
        <Empty icon={<Inbox size={28} />} title="Nothing here" />
      </div>
    );
  return <>{children}</>;
}
