// Systems tab: the systems this board touches.
import { useMemo, type ReactElement } from "react";
import { useQueries, type UseQueryResult } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Network, Plus } from "lucide-react";
import { api } from "@shared/api";
import { SystemPill } from "@shared/board/SystemPill";
import { Button } from "@shared/ui/Button";
import { Empty } from "@shared/ui/Empty";
import { queryFailed } from "@shared/ui/QueryState";
import { Term } from "@shared/ui/Term";
import { plural } from "@shared/format";
import type { TTPReport } from "@shared/types";
import { qk, useEvents, useObservables, useSystems, useTTPReports } from "../../data";
import { useSystemPanel } from "../../systems/context";
import { canEdit, useBoardCtx } from "../ctx";
import { queryStatus, type QueryLike } from "./queryStatus";
import { systemUses, type SystemUse } from "./systemUses";

/** How long a TTP report fetched for its systems stays fresh. */
const REPORT_STALE_MS = 15_000;

/** The board's TTP reports: their data (undefined while one loads), the queries that failed with
 * nothing to show, and whether any is still loading. */
interface ReportResults {
  data: (TTPReport | undefined)[];
  failed: UseQueryResult<TTPReport>[];
  loading: boolean;
}

/** The reports' data and failures; a stable function, so the combined value keeps its identity until a
 * report changes. */
function combineReports(results: UseQueryResult<TTPReport>[]): ReportResults {
  return {
    data: results.map((r) => r.data),
    failed: results.filter(queryFailed),
    loading: results.some((r) => r.isLoading),
  };
}

/** The systems the board touches, and the state of the queries they come from: failed when any of the
 * events, observables, TTP reports or one report failed, so a failure never shows as a missing system,
 * and loading while any of them (or the workspace's systems) loads, so a load never shows as none. */
function useSystemRows(invId: string, wsId: string): { rows: SystemUse[]; query: QueryLike } {
  const events = useEvents(invId);
  const obs = useObservables(invId);
  const systems = useSystems(wsId);
  const ttps = useTTPReports(invId);
  const reports = useQueries({
    queries: (ttps.data ?? []).map((t) => ({
      queryKey: qk.ttp(t.id),
      queryFn: () => api.get<TTPReport>(`/ttp-reports/${t.id}`),
      staleTime: REPORT_STALE_MS,
    })),
    combine: combineReports,
  });
  const rows = useMemo(
    () =>
      systemUses({
        systems: systems.data ?? [],
        events: events.data ?? [],
        observables: obs.data ?? [],
        reports: reports.data,
      }),
    [events.data, obs.data, systems.data, reports.data],
  );
  // a failed refetch keeps what it had: only a query with nothing to show counts as failed
  const failed = [events, obs, ttps, ...reports.failed].filter(queryFailed);
  return {
    rows,
    query: {
      data: failed.length ? undefined : rows,
      isError: failed.length > 0,
      isLoading: [events, obs, systems, ttps].some((q) => q.isLoading) || reports.loading,
      error: failed[0]?.error,
      refetch: () => {
        for (const q of failed) void q.refetch();
      },
    },
  };
}

/** "3 events · 1 identifier · BLUE1-T2". */
function usageLine(s: SystemUse): string {
  return [
    s.events && plural(s.events, "event"),
    s.observables.length && plural(s.observables.length, "identifier"),
    s.ttps.length && s.ttps.join(", "),
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Systems this board touches: event endpoints, observables that name a system, and the
 * systems on its TTP reports. A click opens the system's hub. */
export function SystemsTab(): ReactElement {
  const b = useBoardCtx();
  const systemPanel = useSystemPanel();
  const { rows, query } = useSystemRows(b.invId, b.wsId);
  const status = queryStatus(query, {
    errorTitle: "Could not load the systems",
    isEmpty: !rows.length,
    empty: (
      <Empty
        title="No systems yet"
        term="system"
        action={
          b.perms.team && (
            <Link className="btn btn-sm" to={`/w/${b.wsId}/environment`}>
              <Network size={13} /> Open the Environment page
            </Link>
          )
        }
      >
        Events name a source and a target system, and tagging a host name or IP address that identifies a system links
        it here. The systems your team already knows are on the Environment page.
      </Empty>
    ),
  });

  return (
    <div className="pane-body">
      <div className="pane-toolbar">
        <span className="muted small grow">
          Click a <Term id="system">system</Term> for its hub: identifiers, other boards, events, and TTP reports.
        </span>
        {canEdit(b) && (
          <Button size="sm" icon={<Plus size={13} />} onClick={() => systemPanel.create()}>
            Add system
          </Button>
        )}
      </div>
      {status ?? (
        <ul className="sys-rows">
          {rows.map((s) => (
            <li key={s.id}>
              <button type="button" className="sys-row" onClick={() => systemPanel.open(s.id)}>
                <SystemPill s={s} />
                <span className="faint tiny">{s.kind}</span>
                <span className="grow" />
                <span className="small muted">{usageLine(s)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
