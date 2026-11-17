import { useMemo, type ReactElement } from "react";
import { useSearchParams } from "react-router-dom";
import type { UseQueryResult } from "@tanstack/react-query";
import { FileText } from "lucide-react";
import type { Version } from "@shared/types";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import { Tabs } from "@shared/ui/Tabs";
import { useVersions } from "./data";
import { TlpChips } from "./TlpChips";
import { VersionLine } from "./VersionLine";

type Tab = "pending" | "accepted" | "returned" | "all";
const TABS: readonly string[] = ["pending", "accepted", "returned", "all"] satisfies Tab[];

const isTab = (s: string | null): s is Tab => s !== null && TABS.includes(s);

/** The filters, kept in the URL so a filtered list can be shared and survives a reload. */
interface Filters {
  tab: Tab;
  tlp: string[];
  ws: string;
  actor: string;
  /** Sets or (with "") clears URL parameters. */
  set: (patch: Record<string, string>) => void;
}

function useFilters(): Filters {
  const [params, setParams] = useSearchParams();
  const state = params.get("state");
  return {
    tab: isTab(state) ? state : "pending",
    tlp: (params.get("tlp") || "").split(",").filter(Boolean),
    ws: params.get("ws") || "",
    actor: params.get("actor") || "",
    set: (patch) => {
      const next = new URLSearchParams(params);
      for (const [k, v] of Object.entries(patch)) {
        if (v) next.set(k, v);
        else next.delete(k);
      }
      setParams(next, { replace: true });
    },
  };
}

/** Every TTP report version forwarded to Management, filtered by state, actor, team, and TLP. */
export function VersionsPage(): ReactElement {
  const f = useFilters();
  const query = useVersions(f.tab === "returned" ? "returned,recalled" : f.tab);
  const rows = (query.data ?? []).filter(
    (v) =>
      (!f.tlp.length || f.tlp.includes(v.tlp)) &&
      (!f.ws || v.workspace_name === f.ws) &&
      (!f.actor || v.threat_actor?.id === f.actor),
  );

  return (
    <div className="page mg-page">
      <div className="page-head">
        <div className="titles">
          <h1>Reports</h1>
          <div className="sub">
            Each report describes one attack technique seen on a team's network. Everything forwarded to you, within
            your TLP clearance.
          </div>
        </div>
      </div>
      <Tabs<Tab>
        value={f.tab}
        onChange={(v) => f.set({ state: v === "pending" ? "" : v })}
        tabs={[
          { value: "pending", label: "Awaiting decision" },
          { value: "accepted", label: "Accepted" },
          { value: "returned", label: "Returned" },
          { value: "all", label: "All" },
        ]}
      />
      <VersionFilters versions={query.data} f={f} />
      <VersionList
        query={query}
        rows={rows}
        emptyTitle={f.tab === "pending" ? "Nothing is awaiting a decision" : "No reports match"}
      />
    </div>
  );
}

/** TLP chips, and the actor and team pickers when there is more than one to pick from. */
function VersionFilters({ versions, f }: { versions: Version[] | undefined; f: Filters }): ReactElement {
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const v of versions ?? []) c[v.tlp] = (c[v.tlp] ?? 0) + 1;
    return c;
  }, [versions]);
  // A filter that is set stays offered (and its picker shown) even when no row has its value any more, so a
  // filter is never applied without a control that shows it and clears it.
  const workspaces = useMemo(
    () => [
      ...new Set([
        ...(versions ?? []).flatMap((v) => (v.workspace_name ? [v.workspace_name] : [])),
        ...(f.ws ? [f.ws] : []),
      ]),
    ],
    [versions, f.ws],
  );
  const actors = useMemo(() => {
    const m = new Map<string, string>();
    for (const v of versions ?? []) if (v.threat_actor) m.set(v.threat_actor.id, v.threat_actor.name);
    if (f.actor && !m.has(f.actor)) m.set(f.actor, "(the actor chosen; no report here)");
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [versions, f.actor]);
  return (
    <div className="mg-filters">
      <TlpChips counts={counts} value={f.tlp} onChange={(v) => f.set({ tlp: v.join(",") })} />
      {(actors.length > 1 || !!f.actor) && (
        <select
          className="select mg-ws-select"
          value={f.actor}
          onChange={(e) => f.set({ actor: e.target.value })}
          aria-label="Filter by threat actor"
        >
          <option value="">All threat actors</option>
          {actors.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      )}
      {(workspaces.length > 1 || !!f.ws) && (
        <select
          className="select mg-ws-select"
          value={f.ws}
          onChange={(e) => f.set({ ws: e.target.value })}
          aria-label="Filter by team"
        >
          <option value="">All teams</option>
          {workspaces.map((w) => (
            <option key={w} value={w}>
              {w}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

interface VersionListProps {
  query: UseQueryResult<Version[]>;
  rows: Version[];
  emptyTitle: string;
}

function VersionList({ query, rows, emptyTitle }: VersionListProps): ReactElement {
  if (query.isLoading) return <Loading />;
  if (query.error && !query.data)
    return <LoadError error={query.error} title="Could not load the reports" onRetry={() => query.refetch()} />;
  if (rows.length === 0) return <Empty icon={<FileText size={28} />} title={emptyTitle} />;
  return (
    <ul className="mg-rows">
      {rows.map((v) => (
        <li key={v.id}>
          <VersionLine v={v} />
        </li>
      ))}
    </ul>
  );
}
