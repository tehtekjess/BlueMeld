import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Plus, Save, Trash2 } from "lucide-react";
import { api } from "@shared/api";
import { ALL_TYPES, typeLabel } from "@shared/observables/labels";
import { Button } from "@shared/ui/Button";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import { toast, toastError } from "@shared/toast";
import { keys, useActionTypes, type ActionTypeRow } from "./data";
import { PageHead } from "./common/PageHead";
import { catalogBody, catalogProblem, copyRows, NEW_ACTION } from "./catalog/catalogRows";

// Target types are observable types from the taxonomy (what the request is aimed at).
const TARGET_KINDS = ["", "host", "ip", "domain", "url", "user", "email", "hash", "file", "process"];

/** The fast-lane action catalog, edited as a table and saved in one PUT. */
export function ActionCatalogPage(): ReactElement {
  const { data, isLoading, error, refetch } = useActionTypes();
  const qc = useQueryClient();
  const [rows, setRows] = useState<ActionTypeRow[] | null>(null);
  const [busy, setBusy] = useState(false);
  // What the rows were last measured against: the catalog as loaded, or the rows as last saved. A refetch
  // replaces the rows only when they have no unsaved edits, so someone else's save never drops them.
  const base = useRef<ActionTypeRow[] | null>(null);

  useEffect(() => {
    if (!data) return;
    const next = copyRows(data);
    const was = base.current;
    setRows((current) => (current && was && JSON.stringify(current) !== JSON.stringify(was) ? current : next));
    base.current = next;
  }, [data]);
  const dirty = useMemo(() => !!data && !!rows && JSON.stringify(data) !== JSON.stringify(rows), [data, rows]);
  if (error && !data)
    return <LoadError error={error} onRetry={() => refetch()} title="Could not load the action catalog" />;
  if (isLoading || !rows) return <Loading />;

  const save = async (): Promise<void> => {
    const problem = catalogProblem(rows);
    if (problem) {
      toast(problem, { error: true });
      return;
    }
    setBusy(true);
    try {
      const sent = rows;
      await api.put("/admin/action-types", catalogBody(sent));
      base.current = sent; // the catalog that comes back replaces these rows, not what was edited since
      await qc.invalidateQueries({ queryKey: keys.actions });
      toast("Action catalog saved");
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page">
      <PageHead
        title="Action catalog"
        sub="What investigators can request in the fast lane. Approved requests become tasks routed to the executor group; people join a group on the Users page."
        actions={
          <>
            {dirty && data && (
              <Button variant="ghost" onClick={() => setRows(copyRows(data))}>
                Discard changes
              </Button>
            )}
            <Button icon={<Plus size={15} />} onClick={() => setRows([...rows, { ...NEW_ACTION }])}>
              Add action
            </Button>
            <Button variant="primary" icon={<Save size={15} />} busy={busy} disabled={!dirty} onClick={save}>
              Save
            </Button>
          </>
        }
      />
      <CatalogTable rows={rows} onChange={setRows} />
      <p className="small muted" style={{ marginTop: 10 }}>
        <b>Contains target</b>: carrying the action out cuts its target off the network, so the map shows the system (or
        every system known in the range) as contained. Leave it off for an action that only blocks an address or locks
        an account.
      </p>
      <p className="small muted" style={{ marginTop: 10 }}>
        Saved actions are never deleted, because past requests refer to them; untick Enabled to retire one.
      </p>
    </div>
  );
}

function CatalogTable({
  rows,
  onChange,
}: {
  rows: ActionTypeRow[];
  onChange: (rows: ActionTypeRow[]) => void;
}): ReactElement {
  const groups = [...new Set(rows.map((r) => r.executor_group).filter(Boolean))];
  return (
    <section className="panel">
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Key</th>
              <th>Label</th>
              <th>Platform</th>
              <th>Executor group</th>
              <th>Target type</th>
              <th>Contains target</th>
              <th>Customer approval</th>
              <th>Enabled</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <ActionRow
                key={r.id ?? `new-${i}`}
                row={r}
                onChange={(patch) => onChange(rows.map((x, j) => (j === i ? { ...x, ...patch } : x)))}
                onRemove={() => onChange(rows.filter((_, j) => j !== i))}
              />
            ))}
          </tbody>
        </table>
        <datalist id="executor-groups">
          {[...new Set(["gold", "netops", ...groups])].map((g) => (
            <option key={g} value={g} />
          ))}
        </datalist>
      </div>
    </section>
  );
}

function ActionRow({
  row: r,
  onChange,
  onRemove,
}: {
  row: ActionTypeRow;
  onChange: (patch: Partial<ActionTypeRow>) => void;
  onRemove: () => void;
}): ReactElement {
  // the column headers name the cells for sighted users; each control names its column and its action
  const of = `of ${r.label.trim() || "the new action"}`;
  return (
    <tr className={r.enabled ? undefined : "catalog-retired"}>
      <td className="cell-input">
        <input
          className="input mono"
          aria-label={`Key ${of}`}
          value={r.key}
          disabled={!!r.id}
          placeholder="from label"
          onChange={(e) => onChange({ key: e.target.value.replace(/[^a-z0-9_]/gi, "_").toLowerCase() })}
        />
      </td>
      <td className="cell-input">
        <input
          className="input"
          style={{ minWidth: 260 }}
          aria-label={`Label ${of}`}
          value={r.label}
          onChange={(e) => onChange({ label: e.target.value })}
        />
      </td>
      <td className="cell-input">
        <input
          className="input"
          aria-label={`Platform ${of}`}
          value={r.platform}
          onChange={(e) => onChange({ platform: e.target.value })}
        />
      </td>
      <td className="cell-input">
        <input
          className="input"
          list="executor-groups"
          aria-label={`Executor group ${of}`}
          value={r.executor_group}
          onChange={(e) => onChange({ executor_group: e.target.value })}
        />
      </td>
      <td className="cell-input">
        <select
          className="select"
          aria-label={`Target type ${of}`}
          value={r.target_kind}
          onChange={(e) => onChange({ target_kind: e.target.value })}
        >
          {[...new Set([...TARGET_KINDS, ...ALL_TYPES.map((t) => t.key), r.target_kind])].map((k) => (
            <option key={k} value={k}>
              {k ? typeLabel(k) : "any"}
            </option>
          ))}
        </select>
      </td>
      <td>
        <input
          type="checkbox"
          checked={r.contains_target}
          onChange={(e) => onChange({ contains_target: e.target.checked })}
          aria-label={`Contains the target ${of}`}
        />
      </td>
      <td>
        <input
          type="checkbox"
          checked={r.needs_customer_approval}
          onChange={(e) => onChange({ needs_customer_approval: e.target.checked })}
          aria-label={`Needs the customer's approval ${of}`}
        />
      </td>
      <td>
        <input
          type="checkbox"
          checked={r.enabled}
          onChange={(e) => onChange({ enabled: e.target.checked })}
          aria-label="Enabled"
        />
      </td>
      <td>
        {!r.id && (
          <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} onClick={onRemove} aria-label="Remove" />
        )}
      </td>
    </tr>
  );
}
