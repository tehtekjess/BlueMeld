import { useEffect, useLayoutEffect, useRef, useState, type ReactElement, type RefObject } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Plus, Save, Trash2 } from "lucide-react";
import { toast, toastError } from "@shared/toast";
import { Button } from "@shared/ui/Button";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { queryFailed } from "@shared/ui/QueryState";
import { Loading } from "@shared/ui/Loading";
import { ik } from "../keys";
import { saveLibrary, useLibrary, type LibraryRow, type LibraryValue } from "./data";

/** Minimum cell widths: a wide (textarea) column, and any other text column. */
const WIDE_CELL_MIN_PX = 280;
const CELL_MIN_PX = 140;

/** One column of a library list. */
export interface Col {
  key: string;
  label: string;
  width?: number;
  /** A textarea rather than an input. */
  wide?: boolean;
  /** A checkbox. */
  bool?: boolean;
}

interface ListEditorProps {
  /** The list's API path. */
  path: string;
  columns: Col[];
  /** A new row's values. */
  blank: LibraryRow;
  hint: string;
  /** Why the rows can't be saved, or null when they can. */
  problem?: (rows: readonly LibraryRow[]) => string | null;
}

/** Edit a library list as a table: filter, add, remove and save every row at once. */
export function ListEditor({ path, columns, blank, hint, problem }: ListEditorProps): ReactElement {
  const qc = useQueryClient();
  const q = useLibrary(path);
  const [rows, setRows] = useState<LibraryRow[]>([]);
  const [base, setBase] = useState("[]");
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState("");
  const [focusRow, setFocusRow] = useState<number | null>(null);
  const tableRef = useRef<HTMLTableElement | null>(null);
  // The effect below is keyed on the load time only; it reads the latest values through `latest`.
  const latest = useRef({ data: q.data, rows, base });
  useLayoutEffect(() => {
    latest.current = { data: q.data, rows, base };
  });
  const loadedAt = q.dataUpdatedAt;
  useEffect(() => {
    const { data, rows: current, base: loaded } = latest.current;
    if (data) {
      if (JSON.stringify(current) === loaded) setRows(data); // keep unsaved edits across live refreshes
      setBase(JSON.stringify(data));
    }
  }, [loadedAt]);
  // focus the first box of a row just added (Add clears the filter, so the row is visible)
  useEffect(() => {
    if (focusRow === null) return;
    tableRef.current
      ?.querySelector<HTMLElement>(
        `tr[data-row="${focusRow}"] input:not([type="checkbox"]), tr[data-row="${focusRow}"] textarea`,
      )
      ?.focus();
    setFocusRow(null);
  }, [focusRow]);
  const dirty = JSON.stringify(rows) !== base;
  if (queryFailed(q))
    return <LoadError error={q.error} onRetry={() => q.refetch()} title="Could not load this library" />;
  if (q.isLoading) return <Loading />;
  const add = () => {
    setFilter(""); // a filter would hide the new blank row
    setRows([...rows, { ...blank }]);
    setFocusRow(rows.length);
  };
  const save = async () => {
    const sent = rows;
    const why = problem?.(sent);
    if (why) {
      toast(why, { error: true });
      return;
    }
    setBusy(true);
    try {
      const res = await saveLibrary(path, sent);
      qc.setQueryData(ik.library(path), res);
      // rows edited while the save was in flight stay as edited (and unsaved); otherwise take what was stored
      setRows((current) => (current === sent ? res : current));
      setBase(JSON.stringify(res));
      toast("Saved");
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="panel">
      <div className="panel-head lib-head">
        <input
          className="input"
          style={{ maxWidth: 260 }}
          placeholder="Filter"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <span className="muted small grow">{hint}</span>
        <Button size="sm" icon={<Plus size={13} />} onClick={add}>
          Add
        </Button>
        <Button size="sm" variant="primary" icon={<Save size={13} />} busy={busy} disabled={!dirty} onClick={save}>
          Save
        </Button>
      </div>
      {rows.length ? (
        <ListTable tableRef={tableRef} columns={columns} rows={rows} filter={filter} onRows={setRows} />
      ) : (
        <Empty title="Empty" />
      )}
    </div>
  );
}

interface ListTableProps {
  tableRef: RefObject<HTMLTableElement | null>;
  columns: Col[];
  rows: LibraryRow[];
  filter: string;
  onRows: (rows: LibraryRow[]) => void;
}

/** Rows whose text columns contain the filter, with their index in `rows`. */
function shownRows(rows: LibraryRow[], columns: Col[], filter: string): (readonly [LibraryRow, number])[] {
  const f = filter.toLowerCase();
  return rows
    .map((r, i) => [r, i] as const)
    .filter(
      ([r]) =>
        !filter ||
        columns.some(
          (c) =>
            !c.bool &&
            String(r[c.key] ?? "")
              .toLowerCase()
              .includes(f),
        ),
    );
}

function ListTable({ tableRef, columns, rows, filter, onRows }: ListTableProps): ReactElement {
  const setCell = (i: number, key: string, value: LibraryValue) =>
    onRows(rows.map((x, j) => (j === i ? { ...x, [key]: value } : x)));
  return (
    <div className="table-wrap">
      <table className="table lib-table" ref={tableRef}>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} style={{ width: c.width }}>
                {c.label}
              </th>
            ))}
            <th style={{ width: 40 }} />
          </tr>
        </thead>
        <tbody>
          {shownRows(rows, columns, filter).map(([r, i]) => (
            <tr key={i} data-row={i}>
              {columns.map((c) => (
                <td key={c.key} style={{ minWidth: cellMinWidth(c) }}>
                  <ListCell c={c} value={r[c.key]} onChange={(v) => setCell(i, c.key, v)} />
                </td>
              ))}
              <td>
                <Button
                  variant="ghost"
                  size="sm"
                  icon={<Trash2 size={13} />}
                  aria-label="Remove row"
                  onClick={() => onRows(rows.filter((_, j) => j !== i))}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function cellMinWidth(c: Col): number | undefined {
  if (c.wide) return WIDE_CELL_MIN_PX;
  return c.bool ? undefined : CELL_MIN_PX;
}

interface ListCellProps {
  c: Col;
  value: LibraryValue | undefined;
  onChange: (v: LibraryValue) => void;
}

/** A checkbox, a textarea or an input, by the column. */
function ListCell({ c, value, onChange }: ListCellProps): ReactElement {
  if (c.bool)
    return (
      <input type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked)} aria-label={c.label} />
    );
  const text = String(value ?? "");
  if (c.wide)
    return (
      <textarea
        className="textarea"
        rows={1}
        style={{ minHeight: 34 }}
        value={text}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  return <input className="input" value={text} onChange={(e) => onChange(e.target.value)} />;
}
