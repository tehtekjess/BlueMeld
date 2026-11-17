import { useMemo, useState, type ReactElement } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { api, qs } from "@shared/api";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import { QueryState, type QueryLike } from "@shared/ui/QueryState";
import type { Campaign, ChartData, Technique, ThreatActor } from "@shared/types";
import {
  countTitle,
  filterParams,
  filterValue,
  matrixColumns,
  reportCount,
  type MatrixColumn,
  type Tactic,
} from "./attack";
import { STALE_LIST_MS, STALE_TACTICS_MS } from "./constants";
import { qk, useThreatActors } from "./data";

/** The page's search parameters with the report filter `value` in place of the one they had; others (the
 * open system panel's `?system=`) stay. */
function withFilter(params: URLSearchParams, value: string): URLSearchParams {
  const next = new URLSearchParams(params);
  next.delete("campaign");
  next.delete("actor");
  for (const [k, v] of Object.entries(filterParams(value))) next.set(k, v);
  return next;
}

/** A query's error when it has nothing to show; null while it has data or no error. */
function failureOf(q: UseQueryResult): Error | null {
  return !q.data && q.error ? q.error : null;
}

/** ATT&CK reference: the Enterprise matrix, with how many of this workspace's TTP reports
 * cover each technique, for all of them or for one campaign or threat actor (so the stages with
 * no evidence yet stand out). This is where the training-mode coach sends people. */
export function AttackPage(): ReactElement {
  const { wsId = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const campaign = params.get("campaign") || "";
  const actor = params.get("actor") || "";
  const filter = filterValue(campaign, actor);
  const { tactics, techs, chart, actors } = useMatrixData(wsId, campaign, actor);
  const [q, setQ] = useState("");
  const [showSubs, setShowSubs] = useState(false);
  const cols = useMemo(
    () => matrixColumns(tactics.data ?? [], techs.data ?? [], { query: q, showSubs }),
    [tactics.data, techs.data, q, showSubs],
  );
  if (tactics.isLoading || techs.isLoading) return <Loading />;
  const failed = failureOf(tactics) ?? failureOf(techs);
  if (failed)
    return (
      <LoadError
        error={failed}
        onRetry={() => {
          void tactics.refetch();
          void techs.refetch();
        }}
        title="Could not load the ATT&CK matrix"
      />
    );
  return (
    <div className="page page-wide">
      <div className="page-head">
        <div className="titles">
          <h1>ATT&amp;CK reference</h1>
          <div className="sub">
            Enterprise matrix. Numbers show how many of your team's TTP reports cover a technique
            {filter ? ", for the reports chosen on the right; stages with none are the gaps" : ""}.
          </div>
        </div>
        <ReportFilter
          campaigns={chart.data?.campaigns}
          actors={actors.data}
          value={filter}
          onChange={(v) => setParams((p) => withFilter(p, v), { replace: true })}
        />
        <OptionsError query={chart} title="Could not load the campaigns" />
        <OptionsError query={actors} title="Could not load the threat actors" />
        <div className="search-box" style={{ width: 280 }}>
          <Search size={14} />
          <input className="input" placeholder="Find a technique" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <label className="check small">
          <input type="checkbox" checked={showSubs} onChange={(e) => setShowSubs(e.target.checked)} /> Sub-techniques
        </label>
      </div>
      <div className="matrix">
        {cols.map((col) => (
          <MatrixColumnView key={col.tactic.id} col={col} wsId={wsId} filtered={!!filter} />
        ))}
      </div>
    </div>
  );
}

/** The matrix and what it can be filtered by: the tactics, the techniques with this filter's
 * report counts, the campaigns (from the link chart), and the threat actors. */
function useMatrixData(wsId: string, campaign: string, actor: string) {
  const tactics = useQuery({
    queryKey: ["tactics"],
    queryFn: () => api.get<Tactic[]>("/tactics"),
    staleTime: STALE_TACTICS_MS,
  });
  const techs = useQuery({
    queryKey: ["techniques", wsId, filterValue(campaign, actor)],
    queryFn: () =>
      api.get<Technique[]>(
        `/techniques${qs({ workspace_id: wsId, campaign_id: campaign || undefined, actor_id: actor || undefined })}`,
      ),
  });
  const chart = useQuery({
    queryKey: qk.chart(wsId),
    queryFn: () => api.get<ChartData>(`/workspaces/${wsId}/chart`),
    staleTime: STALE_LIST_MS,
  });
  const actors = useThreatActors();
  return { tactics, techs, chart, actors };
}

/** Whose reports the matrix counts: all of them, one campaign's, or one threat actor's. */
function ReportFilter({
  campaigns,
  actors,
  value,
  onChange,
}: {
  campaigns: Campaign[] | undefined;
  actors: ThreatActor[] | undefined;
  value: string;
  onChange: (value: string) => void;
}): ReactElement {
  return (
    <select
      className="select"
      style={{ maxWidth: 280 }}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      aria-label="Whose reports"
    >
      <option value="">All of our TTP reports</option>
      {!!campaigns?.length && (
        <optgroup label="One campaign">
          {campaigns.map((c) => (
            <option key={c.id} value={`campaign:${c.id}`}>
              {c.name}
              {c.status === "closed" ? " (closed)" : ""}
            </option>
          ))}
        </optgroup>
      )}
      <optgroup label="One threat actor">
        {(actors ?? []).map((a) => (
          <option key={a.id} value={`actor:${a.id}`}>
            {a.name}
          </option>
        ))}
      </optgroup>
    </select>
  );
}

/** Beside the filter: why some of its options are missing (a load error with Try again). Nothing while
 * they load or once they have loaded, so the filter and the matrix stay usable. */
function OptionsError({ query, title }: { query: QueryLike<unknown>; title: string }): ReactElement | null {
  if (!query.isError || query.data !== undefined) return null;
  return <QueryState query={query} errorTitle={title} />;
}

/** A tactic's column; when the matrix is filtered, a tactic with no reports is marked as a gap. */
function MatrixColumnView({
  col: { tactic, items },
  wsId,
  filtered,
}: {
  col: MatrixColumn;
  wsId: string;
  filtered: boolean;
}): ReactElement {
  const used = items.filter((t) => reportCount(t)).length;
  return (
    <div className={`matrix-col${filtered && !used ? " gap" : ""}`}>
      <div className="matrix-head" title={tactic.description}>
        <b>{tactic.name}</b>
        {filtered ? (
          <span className={`tiny ${used ? "matrix-used" : "faint"}`}>{used ? `${used} seen` : "no evidence"}</span>
        ) : (
          <span className="faint tiny">{items.length}</span>
        )}
      </div>
      {items.map((t) => (
        <MatrixCell key={t.attack_id} t={t} wsId={wsId} />
      ))}
    </div>
  );
}

function MatrixCell({ t, wsId }: { t: Technique; wsId: string }): ReactElement {
  const count = reportCount(t);
  return (
    <Link
      to={`/w/${wsId}/attack/${t.attack_id}`}
      className={`matrix-cell${count ? " used" : ""}${t.is_subtechnique ? " sub" : ""}`}
    >
      <span className="mono tiny faint">{t.attack_id}</span>
      <span>{t.name}</span>
      {!!count && (
        <span
          className={`badge ${t.own_count ? "badge-accent" : "badge-outline"}`}
          title={countTitle(t)}
          aria-label={countTitle(t)}
        >
          {count}
          {!!t.sub_count && <span className="matrix-sub"> ({t.sub_count} sub)</span>}
        </span>
      )}
    </Link>
  );
}
