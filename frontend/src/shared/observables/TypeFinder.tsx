import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import { Plus } from "lucide-react";
import { api, errorDetail, HTTP_STATUS } from "../api";
import { toast, toastError } from "../toast";
import { cx } from "../ui/cx";
import { useEscapeLayer } from "../ui/escapeLayer";
import { classify, invalidValue, menu, normalize, storable } from "./classify";
import { registerCustomTypes, typeLabel } from "./labels";
import "./typemenu.css";

/** An observable value with its type, as the finder picks it. */
export interface TypedValue {
  type: string;
  subtype: string | null;
  value: string;
  raw?: string; // the text as typed: changing the type normalizes from it, not from the last guess
}

interface TypeRow {
  kind: "type";
  type: string;
  subtype: string;
  label: string;
  value: string;
  section: string;
  custom: boolean;
}
interface NewRow {
  kind: "new";
  label: string;
  section: string;
}
type Row = TypeRow | NewRow;

/** The best guesses shown above the full list of types. */
const MAX_GUESSES = 5;
/** A new type's name needs at least this many characters. */
const MIN_NEW_TYPE_LENGTH = 2;

/** The finder's rows: the best guesses then every type when `query` is empty, else the types that match it,
 * plus "add a new type" when nothing is named so and `types` doesn't limit the choice. */
function finderRows(value: string, query: string, types: string[] | undefined): Row[] {
  const allowed = (t: string): boolean => storable(t) && (!types || types.includes(t));
  const name = query.trim().replace(/\s+/g, " ");
  const text = name.toLowerCase();
  const all: TypeRow[] = menu(value).flatMap((g) =>
    g.items
      .filter((i) => allowed(i.type))
      .map((i) => ({
        kind: "type" as const,
        type: i.type,
        subtype: i.subtype,
        label: i.label,
        value: i.value,
        section: g.label,
        custom: i.type.startsWith("x_"),
      })),
  );
  const out: Row[] = text
    ? all.filter((r) => `${r.label} ${typeLabel(r.type)} ${r.type} ${r.subtype}`.toLowerCase().includes(text))
    : withGuessesFirst(value, all, allowed);
  const taken = all.some((r) => r.label.toLowerCase() === text || typeLabel(r.type).toLowerCase() === text);
  if (!types && name.length >= MIN_NEW_TYPE_LENGTH && !taken)
    out.push({ kind: "new", label: name, section: "New type" });
  return out;
}

function withGuessesFirst(value: string, all: TypeRow[], allowed: (t: string) => boolean): TypeRow[] {
  const guesses: TypeRow[] = classify(value)
    .filter((c) => allowed(c.type))
    .slice(0, MAX_GUESSES)
    .map((c) => ({
      kind: "type",
      type: c.type,
      subtype: c.subtype,
      label: c.label,
      value: c.value,
      section: "Best guesses",
      custom: false,
    }));
  const seen = new Set(guesses.map((g) => `${g.type}.${g.subtype}`));
  return [...guesses, ...all.filter((r) => !seen.has(`${r.type}.${r.subtype}`))];
}

interface RowProps {
  head: string | null;
  isActive: boolean;
  onHover: () => void;
  onRun: () => void;
}

function NewTypeRow({
  row,
  busy,
  head,
  isActive,
  onHover,
  onRun,
}: RowProps & { row: NewRow; busy: boolean }): ReactElement {
  return (
    <div>
      {head && <div className="tmn-section">{head}</div>}
      <button
        type="button"
        role="option"
        aria-selected={isActive}
        className={cx("tmn-row", "tmn-new", isActive && "active")}
        onMouseDown={(e) => e.preventDefault()}
        onMouseEnter={onHover}
        onClick={onRun}
        disabled={busy}
      >
        <Plus size={13} />
        <span className="grow ellipsis">
          {busy ? "Adding…" : "Add the type"} <b>{row.label}</b>
        </span>
        <span className="faint tiny">for everyone</span>
      </button>
    </div>
  );
}

function TypeOptionRow({
  row,
  isCurrent,
  head,
  isActive,
  onHover,
  onRun,
}: RowProps & { row: TypeRow; isCurrent: boolean }): ReactElement {
  return (
    <div>
      {head && <div className="tmn-section">{head}</div>}
      <button
        type="button"
        role="option"
        aria-selected={isActive}
        className={cx("tmn-row", isActive && "active")}
        onMouseDown={(e) => e.preventDefault()}
        onMouseEnter={onHover}
        onClick={onRun}
      >
        <span className="grow ellipsis">
          <b>{row.label}</b>
          {row.label !== typeLabel(row.type) && <span className="muted"> · {typeLabel(row.type)}</span>}
        </span>
        {isCurrent ? (
          <span className="badge badge-accent">current</span>
        ) : (
          row.custom && <span className="badge badge-outline">custom</span>
        )}
      </button>
    </div>
  );
}

/** Find a type for a value: the best guesses first, then every type (or only `types`), each value
 * normalized for its type. With no `types` limit, a name that matches nothing becomes a new
 * custom type for the organization. Keyboard: arrows, Enter, Escape. The finder is the topmost escape
 * layer while it is open, so Escape leaves the finder, not the dialog or menu it was opened from. */
export function TypeFinder({
  value,
  current,
  types,
  onPick,
  onCancel,
}: {
  value: string;
  current?: { type: string; subtype: string | null };
  types?: string[];
  onPick: (v: TypedValue) => void;
  onCancel: () => void;
}): ReactElement {
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const rows = useMemo(() => finderRows(value, q, types), [value, q, types]);
  useEscapeLayer(onCancel);

  useEffect(() => setActive(0), [q]);
  useEffect(() => {
    list.current?.querySelector(".tmn-row.active")?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const create = async (label: string): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      const t = await api.post<{ key: string; label: string }>("/observable-types", { label });
      registerCustomTypes([t], false);
      onPick({ type: t.key, subtype: "custom", value: normalize(t.key, value) });
    } catch (e) {
      // A 409 naming a built-in type: that type is in the list already.
      const hit = errorDetail(e, HTTP_STATUS.conflict)?.builtin as { label: string } | undefined;
      if (hit && e instanceof Error) {
        toast(`${e.message}: pick it from the list`);
        setQ(hit.label);
      } else toastError(e);
    } finally {
      setBusy(false);
    }
  };
  const run = (r: Row | undefined): void => {
    if (!r) return;
    if (r.kind === "new") {
      void create(r.label); // create shows its own errors
      return;
    }
    // a type that can't hold the value (an IP that is no address) is refused here, as the server would
    const problem = invalidValue(r.type, r.value);
    if (problem) toast(problem, { error: true });
    else onPick({ type: r.type, subtype: r.subtype, value: r.value });
  };
  const keyActions: Record<string, () => void> = {
    ArrowDown: () => setActive((a) => Math.min(rows.length - 1, a + 1)),
    ArrowUp: () => setActive((a) => Math.max(0, a - 1)),
    Enter: () => run(rows[active]),
  };
  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    const action = keyActions[e.key];
    if (!action) return;
    e.preventDefault();
    e.stopPropagation();
    action();
  };

  return (
    <div className="tmn-finder" onKeyDown={handleKeyDown}>
      <input
        className="input tmn-find"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder={types ? "Find a type" : "Find a type, or name a new one"}
        aria-label="Find a type"
        autoFocus
        disabled={busy}
      />
      <div ref={list} className="tmn-list" role="listbox">
        {rows.length === 0 && <div className="tmn-empty small muted">No type matches.</div>}
        {rows.map((r, i) => {
          const prev = rows[i - 1];
          const rowProps: RowProps = {
            head: r.section !== (prev?.section ?? "") ? r.section : null,
            isActive: i === active,
            onHover: () => setActive(i),
            onRun: () => run(r),
          };
          if (r.kind === "new") return <NewTypeRow key="new" row={r} busy={busy} {...rowProps} />;
          const isCurrent = current?.type === r.type && (current.subtype || "") === (r.subtype || "");
          return (
            <TypeOptionRow key={`${r.section}:${r.type}.${r.subtype}`} row={r} isCurrent={isCurrent} {...rowProps} />
          );
        })}
      </div>
      {!types && !q.trim() && (
        <div className="tmn-hint tiny faint">No type fits? Type a name to add one for everyone.</div>
      )}
    </div>
  );
}
