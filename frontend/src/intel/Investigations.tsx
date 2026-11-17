import { useState, type ReactElement } from "react";
import { keepPreviousData, useQuery, type UseQueryResult } from "@tanstack/react-query";
import { api, qs } from "@shared/api";
import { useLabels } from "@shared/auth";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { queryFailed } from "@shared/ui/QueryState";
import { Loading } from "@shared/ui/Loading";
import type { Investigation } from "@shared/types";
import { InvestigationsTable } from "./common/InvestigationsTable";
import { PageHead } from "./common/PageHead";
import { SearchBox } from "./common/SearchBox";
import { WorkspaceFilter } from "./common/WorkspaceFilter";
import { ik } from "./keys";

const WORKSPACE_FILTER_WIDTH_PX = 190;

/** [status query value, label]. */
const STATUS_FILTERS: readonly (readonly [string, string])[] = [
  ["open,draft", "Open"],
  ["", "Any status"],
  ["closed", "Closed"],
  ["merged", "Merged"],
];

/** Every investigation across workspaces (read-only for the Intel cell). */
export function Investigations(): ReactElement {
  const labels = useLabels();
  const [status, setStatus] = useState("open,draft");
  const [ws, setWs] = useState("");
  const [q, setQ] = useState("");
  const query = useQuery({
    queryKey: ik.investigations(status, ws, q.trim()),
    queryFn: () => api.get<Investigation[]>(`/intel/investigations${qs({ status, workspace_id: ws, q: q.trim() })}`),
    placeholderData: keepPreviousData,
  });
  return (
    <div className="page">
      <PageHead
        title={labels.investigations || "Investigations"}
        sub={`Every team's boards across ${labels.workspaces.toLowerCase() || "workspaces"}, read-only. TTP reports are what the teams submit; open a board for the context behind them.`}
      />
      <div className="intel-filters">
        <select
          className="select"
          style={{ width: 170 }}
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          aria-label="Status"
        >
          {STATUS_FILTERS.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
        <WorkspaceFilter value={ws} onChange={setWs} widthPx={WORKSPACE_FILTER_WIDTH_PX} />
        <SearchBox value={q} onChange={setQ} placeholder="Search titles" />
      </div>
      <div className="panel">
        <InvestigationsBody query={query} noun={(labels.investigations || "investigations").toLowerCase()} />
      </div>
    </div>
  );
}

/** The table, or why it isn't there; `noun` is the organization's word for investigations, lower case. */
function InvestigationsBody({ query, noun }: { query: UseQueryResult<Investigation[]>; noun: string }): ReactElement {
  if (queryFailed(query))
    return <LoadError error={query.error} onRetry={() => query.refetch()} title={`Could not load the ${noun}`} />;
  if (query.isLoading) return <Loading />;
  return <InvestigationsTable rows={query.data ?? []} empty={<Empty title={`No ${noun} match`} />} />;
}
