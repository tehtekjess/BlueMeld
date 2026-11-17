import { useMemo, type ReactElement } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import type { UseQueryResult } from "@tanstack/react-query";
import { ArrowRight, FolderOpen } from "lucide-react";
import { useLabels, useMe } from "@shared/auth";
import { ago, fmtTime } from "@shared/format";
import { TeamBadge } from "@shared/teams";
import type { ManagementBoard } from "@shared/types";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import { StatusPill } from "@shared/ui/StatusPill";
import { Tabs } from "@shared/ui/Tabs";
import { useBoards } from "./data";

type Tab = "open" | "closed" | "all";
const TABS: readonly string[] = ["open", "closed", "all"] satisfies Tab[];
const isTab = (s: string | null): s is Tab => s !== null && TABS.includes(s);

/** The filters, kept in the URL so a filtered list can be shared and survives a reload. */
interface Filters {
  tab: Tab;
  /** The team's workspace id ("" for all teams). */
  team: string;
  /** Sets or (with "") clears URL parameters. */
  set: (patch: Record<string, string>) => void;
}

function useFilters(): Filters {
  const [params, setParams] = useSearchParams();
  const state = params.get("state");
  return {
    tab: isTab(state) ? state : "open",
    team: params.get("ws") || "",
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

/** The boards Management may open live, by state and team: every team's boards when the organization lets it read
 * them all, else those its reports rely on. Each opens the read-only live view. */
export function BoardsPage(): ReactElement {
  const labels = useLabels();
  const readsLive = useMe().org.management_view === "live";
  const f = useFilters();
  // the server sorts the boards into the tab's state (open ones include drafts; closed ones, merged ones)
  const query = useBoards(f.tab);
  const rows = (query.data ?? []).filter((b) => !f.team || b.workspace_id === f.team);
  const noun = (labels.investigations || "investigations").toLowerCase();

  return (
    <div className="page mg-page">
      <div className="page-head">
        <div className="titles">
          <h1>{labels.investigations || "Investigations"}</h1>
          <div className="sub">
            {readsLive
              ? `Every team's ${noun}, as they are right now. Read-only.`
              : `The ${noun} behind the reports you have received.`}
          </div>
        </div>
      </div>
      <Tabs<Tab>
        value={f.tab}
        onChange={(v) => f.set({ state: v === "open" ? "" : v })}
        tabs={[
          { value: "open", label: "Open" },
          { value: "closed", label: "Closed" },
          { value: "all", label: "All" },
        ]}
      />
      <TeamPicker boards={query.data} f={f} />
      <BoardList query={query} rows={rows} noun={noun} />
    </div>
  );
}

/** The team picker, when there is more than one team to pick from (or one is picked). Teams are told apart by
 * id: two may share a name. */
function TeamPicker({ boards, f }: { boards: ManagementBoard[] | undefined; f: Filters }): ReactElement | null {
  // a picked team stays offered even when no board has it any more, so the filter can always be seen and cleared
  const teams = useMemo(() => {
    const names = new Map((boards ?? []).map((b) => [b.workspace_id, b.workspace_name]));
    if (f.team && !names.has(f.team)) names.set(f.team, "(the team chosen; no board here)");
    return [...names.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [boards, f.team]);
  if (teams.length <= 1 && !f.team) return null;
  return (
    <div className="mg-filters">
      <select
        className="select mg-ws-select"
        value={f.team}
        onChange={(e) => f.set({ ws: e.target.value })}
        aria-label="Filter by team"
      >
        <option value="">All teams</option>
        {teams.map(([id, name]) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
    </div>
  );
}

interface BoardListProps {
  query: UseQueryResult<ManagementBoard[]>;
  rows: ManagementBoard[];
  /** The organization's word for boards, lower-cased. */
  noun: string;
}

function BoardList({ query, rows, noun }: BoardListProps): ReactElement {
  if (query.isLoading) return <Loading />;
  if (query.error && !query.data)
    return <LoadError error={query.error} title={`Could not load the ${noun}`} onRetry={() => query.refetch()} />;
  if (rows.length === 0) return <Empty icon={<FolderOpen size={28} />} title={`No ${noun} here`} />;
  return (
    <ul className="mg-rows">
      {rows.map((b) => (
        <li key={b.id}>
          <BoardLine b={b} />
        </li>
      ))}
    </ul>
  );
}

/** One board as a list row: its team, number and title, state, and when it last moved. The live view's back link
 * returns to this list as it was filtered. */
function BoardLine({ b }: { b: ManagementBoard }): ReactElement {
  const here = useLocation();
  return (
    <Link to={`/i/${b.id}`} state={{ from: `${here.pathname}${here.search}` }} className="mg-row">
      <div className="mg-row-main">
        <div className="mg-row-title">
          <TeamBadge workspaceId={b.workspace_id} name={b.workspace_name} /> #{b.number} {b.title}
        </div>
        <div className="mg-row-meta">
          <StatusPill status={b.status} />
        </div>
      </div>
      <div className="mg-row-side">
        <span className="small muted" title={fmtTime(b.last_activity_at)}>
          active {ago(b.last_activity_at)}
        </span>
        <ArrowRight size={16} className="faint" />
      </div>
    </Link>
  );
}
