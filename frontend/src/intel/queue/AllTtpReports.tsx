import { useState, type ReactElement } from "react";
import { keepPreviousData, useQuery, type UseQueryResult } from "@tanstack/react-query";
import { api, qs } from "@shared/api";
import { useLabels } from "@shared/auth";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { queryFailed } from "@shared/ui/QueryState";
import { Loading } from "@shared/ui/Loading";
import type { IntelTTPRow } from "@shared/types";
import { ActorSelect } from "../common/ActorSelect";
import { SearchBox } from "../common/SearchBox";
import { TtpTable } from "../common/TtpTable";
import { ik, type TtpReportFilters } from "../keys";
import { WorkspaceFilter } from "../common/WorkspaceFilter";

const WORKSPACE_FILTER_WIDTH_PX = 180;

/** [status query value, label]; "Intel cell" and "Management" are replaced by the org's labels. */
const STATUS_FILTERS: readonly (readonly [string, string])[] = [
  ["", "Any status"],
  ["draft", "Draft (with the team)"],
  ["submitted,intel_review", "With the Intel cell"],
  ["external_review", "External stage"],
  ["with_management", "With Management"],
  ["returned", "Returned"],
  ["accepted", "Accepted"],
  ["withdrawn", "Withdrawn"],
];

/** Every TTP report in the organization (GET /intel/ttp-reports); the last page stays while the next loads. */
function useTtpReports(f: TtpReportFilters): UseQueryResult<IntelTTPRow[]> {
  return useQuery({
    queryKey: ik.ttpReports(f),
    queryFn: () =>
      api.get<IntelTTPRow[]>(
        `/intel/ttp-reports${qs({ status: f.status, workspace_id: f.ws, actor_id: f.actor, attack_id: f.attack, q: f.q })}`,
      ),
    placeholderData: keepPreviousData,
  });
}

/** Every TTP report, filtered by status, workspace, actor, ATT&CK technique and title. */
export function AllTtpReports({ initialStatus }: { initialStatus: string }): ReactElement {
  const labels = useLabels();
  const [status, setStatus] = useState(initialStatus);
  const [ws, setWs] = useState("");
  const [actor, setActor] = useState("");
  const [attack, setAttack] = useState("");
  const [q, setQ] = useState("");
  const query = useTtpReports({ status, ws, actor, attack: attack.trim(), q: q.trim() });
  return (
    <>
      <div className="intel-filters">
        <select
          className="select"
          style={{ width: 210 }}
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          aria-label="Status"
        >
          {STATUS_FILTERS.map(([v, l]) => (
            <option key={v} value={v}>
              {l.replace("Intel cell", labels.intel_cell).replace("Management", labels.management)}
            </option>
          ))}
        </select>
        <WorkspaceFilter value={ws} onChange={setWs} widthPx={WORKSPACE_FILTER_WIDTH_PX} />
        <div style={{ width: 210 }}>
          <ActorSelect value={actor} onChange={setActor} placeholder="Any actor" />
        </div>
        <input
          className="input mono"
          style={{ width: 130 }}
          placeholder="T1566"
          value={attack}
          onChange={(e) => setAttack(e.target.value)}
          aria-label="ATT&CK technique"
        />
        <SearchBox value={q} onChange={setQ} placeholder="Search titles" />
      </div>
      <div className="panel">
        <ReportsTable query={query} />
      </div>
    </>
  );
}

function ReportsTable({ query }: { query: UseQueryResult<IntelTTPRow[]> }): ReactElement {
  if (queryFailed(query))
    return <LoadError error={query.error} onRetry={() => query.refetch()} title="Could not load the TTP reports" />;
  if (query.isLoading) return <Loading />;
  return <TtpTable rows={query.data ?? []} empty={<Empty title="No TTP reports match" />} />;
}
