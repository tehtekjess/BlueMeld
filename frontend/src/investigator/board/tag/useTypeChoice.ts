// The value being tagged and the types it may be: the classifier's groups as rows, which groups
// are open, the highlighted row, and the type the keyboard picked.
import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { loadRecent, menu, type MenuGroup } from "@shared/observables/classify";
import type { Chip } from "@shared/types";
import { useKnownIndex } from "../../data";
import type { TagRequest } from "../ctx";
import { buildTypeRows, initialExpanded, sameType, type Item, type TypeRowModel } from "./model";
import { parseTimestamp } from "./selection";

export interface TypeChoice {
  /** What was typed into a free menu. */
  typed: string;
  /** Type into a free menu (the highlight goes back to the top). */
  type: (v: string) => void;
  /** The value: the selection, or what was typed. */
  text: string;
  groups: MenuGroup[];
  typeRows: TypeRowModel[];
  expanded: Set<string>;
  setExpanded: Dispatch<SetStateAction<Set<string>>>;
  /** The highlighted row (not yet clamped to the rows). */
  active: number;
  setActive: (i: number) => void;
  setTypeSel: (i: number) => void;
  /** The type the actions apply to: the one the keyboard picked. */
  item: Item | undefined;
  /** The value read as a timestamp, if it is one. */
  ts: string | null;
  /** The classifier thinks the value is a time. */
  timeScored: boolean;
}

/** A chip starts on its current type (once its rows are there). */
function useStartOnChipType(
  chip: Chip | undefined,
  typeRows: TypeRowModel[],
  setActive: (i: number) => void,
  setTypeSel: (i: number) => void,
): void {
  const placed = useRef(false);
  useEffect(() => {
    if (placed.current || !chip || !typeRows.length) return;
    placed.current = true;
    const i = typeRows.findIndex((r) => sameType(r.item, chip));
    if (i >= 0) {
      setActive(i);
      setTypeSel(i);
    }
  }, [typeRows, chip, setActive, setTypeSel]);
}

export function useTypeChoice(req: TagRequest, wsId: string): TypeChoice {
  const known = useKnownIndex(wsId);
  const recent = useMemo(() => loadRecent(), []);
  const [typed, setTyped] = useState("");
  const text = req.free ? typed : req.text;
  const groups = useMemo(
    () => (text.trim() ? menu(text, { before: req.before, header: req.header, known: known.data, recent }) : []),
    [text, req.before, req.header, known.data, recent],
  );
  const [expanded, setExpanded] = useState<Set<string>>(() => initialExpanded(req));
  const [active, setActive] = useState(0);
  const [typeSel, setTypeSel] = useState(0);
  const typeRows = useMemo(() => buildTypeRows(groups, expanded), [groups, expanded]);
  useStartOnChipType(req.chip, typeRows, setActive, setTypeSel);
  const ts = useMemo(() => parseTimestamp(text), [text]);
  const type = (v: string): void => {
    setTyped(v);
    setActive(0);
    setTypeSel(0);
  };
  return {
    typed,
    type,
    text,
    groups,
    typeRows,
    expanded,
    setExpanded,
    active,
    setActive,
    setTypeSel,
    item: typeRows[Math.min(typeSel, typeRows.length - 1)]?.item,
    ts,
    timeScored: (groups.find((g) => g.key === "time")?.best ?? 0) > 0,
  };
}
