import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { clone, type RawField, type TemplateRow } from "./fields";

/** The editable fields of one template level, and which cards are open. */
export interface LevelFields {
  fields: RawField[];
  /** The fields differ from what was last loaded or saved. */
  dirty: boolean;
  open: ReadonlySet<number>;
  toggle: (i: number) => void;
  update: (i: number, f: RawField) => void;
  /** Swap a field with its neighbour above (-1) or below (1). */
  move: (i: number, d: -1 | 1) => void;
  /** Append a field, opened. */
  add: (f: RawField) => void;
  remove: (i: number) => void;
  /** Append an entry that drops the inherited field `key`. */
  removeInherited: (key: string) => void;
  /** Go back to the last loaded or saved fields. */
  discard: () => void;
  /** Take over the fields the server stored for the `sent` fields; fields edited since the send stay edited. */
  markSaved: (stored: RawField[], sent: RawField[]) => void;
}

/** Local edits of a level's fields. A fresh server copy (a new `updated_at`) replaces them only when
 * nothing is being edited. */
export function useLevelFields(row: TemplateRow | undefined): LevelFields {
  const [fields, setFields] = useState<RawField[]>(() => clone(row?.fields ?? []));
  const [saved, setSaved] = useState<string>(JSON.stringify(row?.fields ?? []));
  const [open, setOpen] = useState<Set<number>>(new Set());
  // The effect below is keyed on the save time only; it reads the latest values through `latest`.
  const latest = useRef({ row, fields, saved });
  useLayoutEffect(() => {
    latest.current = { row, fields, saved };
  });
  const updatedAt = row?.updated_at;
  useEffect(() => {
    const { row: r, fields: f, saved: s } = latest.current;
    if (r && JSON.stringify(f) === s) {
      setFields(clone(r.fields));
      setSaved(JSON.stringify(r.fields));
    }
  }, [updatedAt]);

  const markSaved = (stored: RawField[], sent: RawField[]) => {
    setFields((current) => (current === sent ? clone(stored) : current));
    setSaved(JSON.stringify(stored));
  };
  const toggle = (i: number) => {
    const n = new Set(open);
    if (n.has(i)) n.delete(i);
    else n.add(i);
    setOpen(n);
  };
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    const here = fields[i];
    const there = fields[j];
    if (!here || !there) return;
    const next = [...fields];
    next[i] = there;
    next[j] = here;
    setFields(next);
    // an open card stays open as it moves (the cards are by position)
    setOpen(new Set([...open].map((k) => swappedIndex(k, i, j))));
  };
  return {
    fields,
    dirty: JSON.stringify(fields) !== saved,
    open,
    toggle,
    update: (i, f) => setFields(fields.map((x, j) => (j === i ? f : x))),
    move,
    add: (f) => {
      setFields([...fields, f]);
      setOpen(new Set([...open, fields.length]));
    },
    remove: (i) => {
      setFields(fields.filter((_, j) => j !== i));
      // the cards below move up one place, and stay open or closed as they were
      setOpen(new Set([...open].filter((k) => k !== i).map((k) => (k > i ? k - 1 : k))));
    },
    removeInherited: (key) => setFields([...fields, { key, remove: true }]),
    discard: () => setFields(JSON.parse(saved) as RawField[]),
    markSaved,
  };
}

/** Where the card at `k` is after the cards at `i` and `j` swap places. */
function swappedIndex(k: number, i: number, j: number): number {
  if (k === i) return j;
  if (k === j) return i;
  return k;
}
