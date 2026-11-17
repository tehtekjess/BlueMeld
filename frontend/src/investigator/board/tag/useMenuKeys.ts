// The tag menu's keyboard: arrows move, Enter accepts, 1 to 9 pick a numbered type, → and ←
// open and close a group's subtypes (→ on "This identifies…" opens the system picker), I flags
// as an IOC, Esc backs out of a panel or closes the menu. The keyboard picks the type the
// actions apply to; the pointer only highlights, so passing over other types on the way to an
// action doesn't swap the actions out from under it.
import type { Dispatch, KeyboardEvent, SetStateAction } from "react";
import type { Row, TypeRowModel } from "./model";
import type { TagActions } from "./useTagActions";

const DIGIT_RE = /^[1-9]$/;
const FIELD_TAGS: ReadonlySet<string> = new Set(["INPUT", "TEXTAREA", "SELECT"]);

export interface MenuCursor {
  rows: Row[];
  typeRows: TypeRowModel[];
  /** The highlighted row (always within `rows`). */
  active: number;
  setActive: (i: number) => void;
  setTypeSel: (i: number) => void;
  expanded: ReadonlySet<string>;
  setExpanded: Dispatch<SetStateAction<Set<string>>>;
}

/** A group head with no match is not a guess: "Other" opens the finder (every type, or name a
 * new one), and a group with subtypes opens them rather than guessing one. */
function headStep(r: TypeRowModel, expanded: ReadonlySet<string>): "finder" | "expand" | null {
  if (!r.head || r.group.best > 0) return null;
  if (r.group.key === "other") return "finder";
  return r.group.items.length > 1 && !expanded.has(r.group.key) ? "expand" : null;
}

export interface RowMoves {
  /** Highlight row `i` (clamped); a type row also becomes the type the actions apply to. */
  move: (i: number) => void;
  /** Run an action row, or accept a type row's type. */
  runRow: (r: Row | undefined) => void;
  openGroup: () => void;
  closeGroup: () => void;
}

export function useRowMoves(c: MenuCursor, actions: TagActions): RowMoves {
  const move = (i: number): void => {
    const n = Math.max(0, Math.min(c.rows.length - 1, i));
    c.setActive(n);
    if (c.rows[n]?.kind === "type") c.setTypeSel(n);
  };
  const runRow = (r: Row | undefined): void => {
    if (!r || actions.busy) return;
    if (r.kind === "action") {
      r.run();
      return;
    }
    const step = headStep(r, c.expanded);
    if (step === "finder") actions.setSub("other");
    else if (step === "expand") c.setExpanded((x) => new Set(x).add(r.group.key));
    else void actions.accept(r.item);
  };
  const openGroup = (): void => {
    const r = c.rows[c.active];
    if (r?.kind !== "type") return;
    c.setExpanded((s) => new Set(s).add(r.group.key));
  };
  const closeGroup = (): void => {
    const r = c.rows[c.active];
    if (r?.kind !== "type") return;
    c.setExpanded((s) => {
      const n = new Set(s);
      n.delete(r.group.key);
      return n;
    });
    if (r.head) return;
    const head = c.typeRows.findIndex((x) => x.head && x.group.key === r.group.key);
    if (head >= 0) move(head);
  };
  return { move, runRow, openGroup, closeGroup };
}

/** A key that only counts outside text fields and without modifiers. */
function isPlain(e: KeyboardEvent): boolean {
  const inField = e.target instanceof HTMLElement && FIELD_TAGS.has(e.target.tagName);
  return !inField && !e.ctrlKey && !e.metaKey && !e.altKey;
}

/** The menu's key handler. Nothing leaks to the board's shortcuts while the menu is open. */
export function useMenuKeys(
  c: MenuCursor,
  actions: TagActions,
  { editable }: { editable: boolean },
): { onKeyDown: (e: KeyboardEvent) => void; moves: RowMoves } {
  const moves = useRowMoves(c, actions);
  const { move, runRow } = moves;
  const toggleIoc = (): void => {
    if (editable) actions.toggleIoc();
  };
  const navKeys: Record<string, () => void> = {
    ArrowDown: () => move(c.active + 1),
    ArrowUp: () => move(c.active - 1),
    Enter: () => runRow(c.rows[c.active]),
  };
  const plainKeys: Record<string, () => void> = {
    ArrowRight: () => (c.rows[c.active]?.key === "identifies" ? actions.setSub("system") : moves.openGroup()),
    ArrowLeft: moves.closeGroup,
    i: toggleIoc,
    I: toggleIoc,
  };
  const numbered = (n: number): (() => void) | undefined => {
    const r = c.typeRows.find((x) => x.num === n);
    if (!r) return undefined;
    return () => {
      move(c.rows.indexOf(r));
      runRow(r);
    };
  };
  const handlerFor = (e: KeyboardEvent): (() => void) | undefined => {
    const nav = navKeys[e.key];
    if (nav || !isPlain(e)) return nav;
    return DIGIT_RE.test(e.key) ? numbered(Number(e.key)) : plainKeys[e.key];
  };
  const onKeyDown = (e: KeyboardEvent): void => {
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      if (actions.sub) actions.setSub(null);
      else actions.close();
      return;
    }
    if (actions.sub) return;
    const handler = handlerFor(e);
    if (!handler) return;
    e.preventDefault();
    handler();
  };
  return { onKeyDown, moves };
}
