import { useEffect, useState, type ReactElement } from "react";
import { ChevronDown, ChevronRight, RefreshCw, Search } from "lucide-react";
import { fmtTime } from "@shared/format";
import { Button } from "@shared/ui/Button";
import { Empty } from "@shared/ui/Empty";
import { Field } from "@shared/ui/Field";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import { QueryState } from "@shared/ui/QueryState";
import { useUsers, type AuditRow } from "./data";
import { PageHead } from "./common/PageHead";
import { NO_AUDIT_FILTERS, useAuditLog, type AuditFilters } from "./logs/useAuditLog";

/** Spaces per level when an entry's detail is shown in full. */
const DETAIL_JSON_INDENT = 2;

/** The audit log: every state transition, decision, export and admin change, filtered and paged. */
export function AuditPage(): ReactElement {
  const log = useAuditLog();
  const { load } = log;

  useEffect(() => {
    void load(NO_AUDIT_FILTERS);
  }, [load]);

  return (
    <div className="page">
      <PageHead
        title="Audit log"
        sub="Every state transition, version, decision, export, download, and admin change."
      />
      <AuditFilterForm busy={log.loading && !log.rows.length} onLoad={load} />
      <section className="panel">
        <AuditEntries rows={log.rows} loading={log.loading} error={log.error} onRetry={() => void load(log.filters)} />
      </section>
      {log.more && (
        <div style={{ textAlign: "center", marginTop: 12 }}>
          <Button busy={log.loading} onClick={() => load(log.filters, log.rows[log.rows.length - 1]?.id)}>
            Load older
          </Button>
        </div>
      )}
    </div>
  );
}

interface AuditFilterFormProps {
  /** The first page is loading. */
  busy: boolean;
  /** Load the newest page with these filters. */
  onLoad: (filters: AuditFilters) => Promise<void>;
}

/** The filters as typed, kept here so typing redraws the form and not the table of entries below it.
 * Filter loads them; Clear empties them and loads everything. */
function AuditFilterForm({ busy, onLoad }: AuditFilterFormProps): ReactElement {
  const [action, setAction] = useState("");
  const [actor, setActor] = useState("");
  const [target, setTarget] = useState("");
  return (
    <form
      className="filters"
      onSubmit={(e) => {
        e.preventDefault();
        void onLoad({ action, actor, target });
      }}
    >
      <Field label="Action starts with">
        <input
          className="input mono"
          placeholder="e.g. version., evidence."
          value={action}
          onChange={(e) => setAction(e.target.value)}
        />
      </Field>
      <ActorFilter value={actor} onChange={setActor} />
      <Field label="Target id">
        <input
          className="input mono"
          placeholder="inv_…, ev_…, ver_…"
          value={target}
          onChange={(e) => setTarget(e.target.value)}
        />
      </Field>
      <Button type="submit" variant="primary" icon={<Search size={15} />} busy={busy}>
        Filter
      </Button>
      <Button
        icon={<RefreshCw size={15} />}
        onClick={() => {
          setAction("");
          setActor("");
          setTarget("");
          void onLoad(NO_AUDIT_FILTERS);
        }}
      >
        Clear
      </Button>
    </form>
  );
}

/** The Actor filter: anyone, or one of the organization's users. If the users fail to load, their load
 * error with Try again stands in place of the list. */
function ActorFilter({ value, onChange }: { value: string; onChange: (id: string) => void }): ReactElement {
  const users = useUsers();
  return (
    <Field label="Actor">
      {users.isError && users.data === undefined ? (
        <QueryState query={users} errorTitle="Could not load the users" />
      ) : (
        <select className="select" value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">Anyone</option>
          {(users.data ?? []).map((u) => (
            <option key={u.id} value={u.id}>
              {u.display_name}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

interface AuditEntriesProps {
  rows: AuditRow[];
  loading: boolean;
  error: unknown;
  onRetry: () => void;
}

function AuditEntries({ rows, loading, error, onRetry }: AuditEntriesProps): ReactElement {
  const [open, setOpen] = useState<number | null>(null);
  if (error) return <LoadError error={error} onRetry={onRetry} title="Could not load the audit log" />;
  if (loading && !rows.length) return <Loading />;
  if (!rows.length) return <Empty title="No entries match" />;
  return (
    // the table scrolls sideways on a narrow screen, so a keyboard user must be able to focus it
    <div className="table-wrap" role="region" aria-label="Audit log entries" tabIndex={0}>
      <table className="table">
        <thead>
          <tr>
            <th />
            <th>When</th>
            <th>Actor</th>
            <th>Action</th>
            <th>Target</th>
            <th>Detail</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <AuditEntry key={r.id} row={r} open={open === r.id} onToggle={() => setOpen(open === r.id ? null : r.id)} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function AuditEntry({ row: r, open, onToggle }: { row: AuditRow; open: boolean; onToggle: () => void }): ReactElement {
  const hasDetail = Object.keys(r.detail).length > 0;
  return (
    <>
      <tr
        className={hasDetail ? "clickable" : undefined}
        onClick={() => {
          if (hasDetail) onToggle();
        }}
      >
        <td style={{ width: 24 }}>{hasDetail && (open ? <ChevronDown size={14} /> : <ChevronRight size={14} />)}</td>
        <td className="small">{fmtTime(r.created_at, { seconds: true })}</td>
        <td>
          {r.actor_name}
          {r.actor_kind !== "user" && (
            <span className="badge" style={{ marginLeft: 6 }}>
              {r.actor_kind}
            </span>
          )}
        </td>
        <td className="mono small">{r.action}</td>
        <td className="small">
          {r.target_type && <span className="muted">{r.target_type} </span>}
          <span className="mono">{r.target_id}</span>
        </td>
        <td>
          <div className="detail-json">{hasDetail ? JSON.stringify(r.detail) : ""}</div>
        </td>
      </tr>
      {open && (
        <tr>
          <td />
          <td colSpan={5}>
            <pre className="small" style={{ background: "var(--surface-2)", padding: 10, borderRadius: 6 }}>
              {JSON.stringify(r.detail, null, DETAIL_JSON_INDENT)}
            </pre>
          </td>
        </tr>
      )}
    </>
  );
}
