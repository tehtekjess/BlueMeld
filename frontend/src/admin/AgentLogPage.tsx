import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import { ChevronDown, ChevronRight, RefreshCw } from "lucide-react";
import { api, qs } from "@shared/api";
import { fmtTime } from "@shared/format";
import { Button } from "@shared/ui/Button";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import { toastError } from "@shared/toast";
import type { AgentLogRow } from "./data";
import { PageHead } from "./common/PageHead";

/** The newest exchanges shown; the log is for spot checks, not paging through history. */
const AGENT_LOG_LIMIT = 300;

const STATUS_BADGE: Record<string, string> = {
  ok: "badge-ok",
  redacted: "badge-warn",
  offline: "",
  // the asker's model allowance was used, so the question bank answered
  limited: "badge-info",
  error: "badge-danger",
  paused: "",
  // asked for, not yet run; or dropped before its turn (the board closed, or the coach was paused)
  queued: "",
  dropped: "",
};

/** Every coach, map-agent and campaign-draft exchange, with its output-guard hits. */
export function AgentLogPage(): ReactElement {
  const [agent, setAgent] = useState("");
  const [rows, setRows] = useState<AgentLogRow[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  // The number of the newest load: the answer to an earlier one (the agent picked before, or a slow refresh
  // overtaken by the next) is dropped, so the rows always belong to the agent shown.
  const newest = useRef(0);
  // `fresh`: nothing is shown yet, so a failure replaces the spinner instead of toasting
  const load = useCallback(
    async ({ fresh }: { fresh: boolean }): Promise<void> => {
      const request = ++newest.current;
      setError(null);
      try {
        const page = await api.get<AgentLogRow[]>(`/admin/agent-log${qs({ agent, limit: AGENT_LOG_LIMIT })}`);
        if (request === newest.current) setRows(page);
      } catch (e) {
        if (request !== newest.current) return;
        if (fresh) setError(e);
        else toastError(e);
      }
    },
    [agent],
  );
  useEffect(() => {
    setRows(null);
    void load({ fresh: true });
  }, [load]);

  return (
    <div className="page">
      <PageHead
        title="Agent log"
        sub="Every coach, map-agent, and campaign-draft exchange: trigger, mode, prompt hash, response, and output-guard hits."
        actions={
          <>
            {/* the agents that write to the log: agents/coach.py, agents/map_agent.py, linkchart/campaigns.py */}
            <select
              className="select"
              style={{ width: 160 }}
              value={agent}
              onChange={(e) => setAgent(e.target.value)}
              aria-label="Agent"
            >
              <option value="">All agents</option>
              <option value="coach">Coach</option>
              <option value="map">Map agent</option>
              <option value="campaign">Campaign drafts</option>
            </select>
            <Button icon={<RefreshCw size={15} />} onClick={() => load({ fresh: !rows })} aria-label="Refresh" />
          </>
        }
      />
      <section className="panel">
        <AgentLogEntries rows={rows} error={error} onRetry={() => void load({ fresh: true })} />
      </section>
    </div>
  );
}

interface AgentLogEntriesProps {
  rows: AgentLogRow[] | null;
  error: unknown;
  onRetry: () => void;
}

function AgentLogEntries({ rows, error, onRetry }: AgentLogEntriesProps): ReactElement {
  const [open, setOpen] = useState<number | null>(null);
  if (error && !rows) return <LoadError error={error} onRetry={onRetry} title="Could not load the agent log" />;
  if (!rows) return <Loading />;
  if (!rows.length) return <Empty title="No agent exchanges yet" />;
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th />
            <th>When</th>
            <th>Agent</th>
            <th>Trigger</th>
            <th>Mode</th>
            <th>Model</th>
            <th>Status</th>
            <th>Guard hits</th>
            <th>Where</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <AgentLogEntry
              key={r.id}
              row={r}
              open={open === r.id}
              onToggle={() => setOpen(open === r.id ? null : r.id)}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function AgentLogEntry({
  row: r,
  open,
  onToggle,
}: {
  row: AgentLogRow;
  open: boolean;
  onToggle: () => void;
}): ReactElement {
  return (
    <>
      <tr className="clickable" onClick={onToggle}>
        <td style={{ width: 24 }}>{open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</td>
        <td className="small">{fmtTime(r.created_at, { seconds: true })}</td>
        <td>{r.agent}</td>
        <td className="small">{r.trigger}</td>
        <td className="small">{r.mode ?? "—"}</td>
        <td className="mono small">{r.model ?? "—"}</td>
        <td>
          <span className={`badge ${STATUS_BADGE[r.status] ?? ""}`}>{r.status}</span>
        </td>
        <td className="small">
          {r.guard_hits.length ? (
            <span className="badge badge-warn">
              {r.guard_hits.length} hit{r.guard_hits.length === 1 ? "" : "s"}
              {r.regenerations ? `, ${r.regenerations} regen` : ""}
            </span>
          ) : (
            <span className="faint">—</span>
          )}
        </td>
        <Where row={r} />
      </tr>
      {open && (
        <tr>
          <td />
          <td colSpan={8} className="wrap">
            <AgentExchange row={r} />
          </td>
        </tr>
      )}
    </>
  );
}

/** Where the exchange ran: its investigation's id, or for one on a team's plan, the team. */
function Where({ row: r }: { row: AgentLogRow }): ReactElement {
  if (r.investigation_id) return <td className="mono small">{r.investigation_id}</td>;
  return <td className="small">{r.workspace_name ? `Plan · ${r.workspace_name}` : "—"}</td>;
}

/** One exchange in full: prompt hash, error, guard hits, the response, and why the question bank asked. */
function AgentExchange({ row: r }: { row: AgentLogRow }): ReactElement {
  return (
    <div className="col small" style={{ gap: 8, whiteSpace: "normal" }}>
      <div>
        <span className="muted">Prompt hash </span>
        <span className="mono">{r.prompt_hash}</span>
      </div>
      {r.error && <div className="callout callout-danger">{r.error}</div>}
      {r.guard_hits.length > 0 && (
        <div>
          <div className="section-title">Guard hits</div>
          {r.guard_hits.map((h, i) => (
            <div key={i} className="mono">
              {h.rule}
              {h.detail ? ` (${h.detail})` : ""}: {h.match}
            </div>
          ))}
        </div>
      )}
      {r.response && (
        <div>
          <div className="section-title">Response</div>
          <pre style={{ background: "var(--surface-2)", padding: 10, borderRadius: 6 }}>{r.response}</pre>
        </div>
      )}
      {r.reasons && r.reasons.length > 0 && (
        <div>
          <div className="section-title">Why the question bank asked</div>
          <ol style={{ margin: 0, paddingLeft: "1.4em" }}>
            {r.reasons.map((reason, i) => (
              <li key={i}>{reason}</li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
