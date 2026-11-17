// A searchable list of the workspace's systems, to pick one (a host, a merge target).
import { useState, type ReactElement } from "react";
import { Search } from "lucide-react";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import { queryFailed } from "@shared/ui/QueryState";
import type { System } from "@shared/types";
import { useSystems } from "../data";
import { BandDot } from "./BandDot";

/** The most systems the list shows; typing narrows it. */
const MAX_ROWS = 200;
/** Identifiers shown beside each system (besides its name). */
const IDENTIFIERS_SHOWN = 2;

function matches(s: System, q: string): boolean {
  if (!q) return true;
  const t = q.toLowerCase();
  return (
    s.label.toLowerCase().includes(t) ||
    s.role.toLowerCase().includes(t) ||
    s.identifiers.some((i) => i.value.toLowerCase().includes(t))
  );
}

export interface SystemPickerProps {
  wsId: string;
  /** Systems not offered (the system itself, its guests). */
  exclude?: string[];
  onPick: (s: System) => void;
  /** The system currently chosen, marked as selected. */
  selected?: string | null;
  autoFocus?: boolean;
}

/** Searchable list of this workspace's systems; `exclude` hides some (the system itself). */
export function SystemPicker({
  wsId,
  exclude = [],
  onPick,
  selected,
  autoFocus = true,
}: SystemPickerProps): ReactElement {
  const q = useSystems(wsId);
  const [text, setText] = useState("");
  const rows = (q.data ?? []).filter((s) => !exclude.includes(s.id) && matches(s, text)).slice(0, MAX_ROWS);
  return (
    <div className="sys-picker">
      <div className="search-box">
        <Search size={14} />
        <input
          className="input"
          placeholder="Find a system by name, address, or role"
          value={text}
          onChange={(e) => setText(e.target.value)}
          autoFocus={autoFocus}
        />
      </div>
      {q.isLoading && <Loading />}
      {queryFailed(q) && <LoadError error={q.error} onRetry={() => q.refetch()} title="Could not load the systems" />}
      {q.data && <PickerRows rows={rows} selected={selected} onPick={onPick} />}
    </div>
  );
}

function PickerRows({
  rows,
  selected,
  onPick,
}: {
  rows: System[];
  selected?: string | null;
  onPick: (s: System) => void;
}): ReactElement {
  if (!rows.length)
    return (
      <div className="muted small" style={{ padding: 8 }}>
        No systems match.
      </div>
    );
  return (
    <div className="sys-picker-list" role="listbox">
      {rows.map((s) => (
        <button
          key={s.id}
          type="button"
          role="option"
          aria-selected={selected === s.id}
          className={selected === s.id ? "active" : ""}
          onClick={() => onPick(s)}
        >
          <BandDot band={s.band} />
          <span className="grow ellipsis">
            <b>{s.label}</b>
            {s.role && <span className="muted"> · {s.role}</span>}
          </span>
          <span className="mono faint small ellipsis" style={{ maxWidth: 170 }}>
            {s.identifiers
              .filter((i) => i.value !== s.label)
              .slice(0, IDENTIFIERS_SHOWN)
              .map((i) => i.value)
              .join(", ")}
          </span>
        </button>
      ))}
    </div>
  );
}
