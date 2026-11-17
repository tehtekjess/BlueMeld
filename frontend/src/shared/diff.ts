// Values before and after a change, as rows of a `DiffTable` (shared/ui/DiffTable.tsx): Intel's changes since the
// previous version, and a card's edit history.

/** A line of a text, marked when the other text has no such line. */
export interface MarkedLine {
  text: string;
  changed: boolean;
}

/** One side of a changed field. */
export type DiffCell =
  | { kind: "text"; text: string }
  | { kind: "tlp"; tlp: string | null }
  | { kind: "list"; change: "add" | "del"; items: string[] }
  | { kind: "lines"; lines: { id: string; text: string | null }[] }
  | { kind: "marked"; change: "add" | "del"; lines: MarkedLine[] };

/** A changed field: its value before and after. `id` keys a row whose label may repeat. */
export interface DiffRow {
  id?: string;
  label: string;
  from: DiffCell;
  to: DiffCell;
}

/** A diff table's column headings: the field's name, its value before, and its value after. */
export interface DiffHeads {
  label: string;
  from: string;
  to: string;
}

/** The lines of `text`, each marked when `other` lacks it: the lines an edit removed (`text` the earlier text) or
 * added (`text` the later one). Lines are compared whole, so a line edited in place shows as removed and added. */
export function markLines(text: string, other: string): MarkedLine[] {
  const kept = new Set(other.split("\n"));
  return text.split("\n").map((line) => ({ text: line, changed: !kept.has(line) }));
}
