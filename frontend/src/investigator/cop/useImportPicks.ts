// Which rows of a COP release diff are picked for import, and the filters that narrow it.
import { useEffect, useMemo, useState } from "react";
import type { CopDiff, DiffRow } from "../data";
import { editedOf } from "./importLabels";

const NO_ROWS: DiffRow[] = [];
const STATUSES = ["new", "changed", "same"] as const;

/** Narrow the rows shown (and imported) to one subnet, zone, or layer; "" is every one. */
export interface ImportFilters {
  subnet: string;
  zone: string;
  layer: string;
}

export interface ImportPicks {
  rows: DiffRow[];
  facets: { subnets: string[]; zones: string[]; layers: string[] };
  filters: ImportFilters;
  setFilter: (key: keyof ImportFilters, value: string) => void;
  /** The rows the filters show, grouped by status (empty groups left out). */
  groups: { status: DiffRow["status"]; rows: DiffRow[] }[];
  isPicked: (copSystemId: string) => boolean;
  toggle: (copSystemIds: string[], on: boolean) => void;
  /** What an import brings in: the rows that are ticked and shown (the filters narrow the import). */
  toImport: string[];
  /** Ticked rows the filters hide. */
  hiddenPicked: number;
  /** Fields the team edited on systems they are about to import. */
  editedFields: string[];
  overwrite: Set<string>;
  toggleOverwrite: (field: string, on: boolean) => void;
}

function uniq(xs: (string | null | undefined)[]): string[] {
  return [...new Set(xs.filter((x): x is string => !!x))].sort();
}

function matchesFilters(r: DiffRow, f: ImportFilters): boolean {
  return (!f.subnet || r.subnet === f.subnet) && (!f.zone || r.zone === f.zone) && (!f.layer || r.layer === f.layer);
}

function editedFieldsOf(rows: DiffRow[], toImport: string[]): string[] {
  const ids = new Set(toImport);
  const edited = rows
    .filter((r) => ids.has(r.cop_system_id))
    .flatMap((r) => (r.changes ?? []).filter(editedOf).map((c) => c.field));
  return [...new Set(edited)];
}

function withToggled(set: Set<string>, ids: string[], on: boolean): Set<string> {
  const n = new Set(set);
  for (const id of ids) {
    if (on) n.add(id);
    else n.delete(id);
  }
  return n;
}

/** The import dialog's picks over `diff`; new and changed rows start picked. */
export function useImportPicks(diff: CopDiff | undefined): ImportPicks {
  const rows = diff?.systems ?? NO_ROWS;
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const [filters, setFilters] = useState<ImportFilters>({ subnet: "", zone: "", layer: "" });
  const [overwrite, setOverwrite] = useState<Set<string>>(new Set());

  // new and changed rows start picked
  useEffect(() => {
    if (diff)
      setPicked((cur) => cur ?? new Set(diff.systems.filter((r) => r.status !== "same").map((r) => r.cop_system_id)));
  }, [diff]);
  const sel = picked ?? new Set<string>();

  const facets = useMemo(
    () => ({
      subnets: uniq(rows.map((r) => r.subnet)),
      zones: uniq(rows.map((r) => r.zone)),
      layers: uniq(rows.map((r) => r.layer)),
    }),
    [rows],
  );
  const shown = rows.filter((r) => matchesFilters(r, filters));
  const groups = STATUSES.map((st) => ({ status: st, rows: shown.filter((r) => r.status === st) })).filter(
    (g) => g.rows.length,
  );
  const toImport = shown.filter((r) => sel.has(r.cop_system_id)).map((r) => r.cop_system_id);

  return {
    rows,
    facets,
    filters,
    setFilter: (key, value) => setFilters((f) => ({ ...f, [key]: value })),
    groups,
    isPicked: (id) => sel.has(id),
    toggle: (ids, on) => setPicked(withToggled(sel, ids, on)),
    toImport,
    hiddenPicked: sel.size - toImport.length,
    editedFields: editedFieldsOf(rows, toImport),
    overwrite,
    toggleOverwrite: (field, on) => setOverwrite(withToggled(overwrite, [field], on)),
  };
}
