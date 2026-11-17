// What a viewer collapsed or expanded by hand, per workspace in this browser, over a view's own default that collapses
// some things by size: the network map's subnets, the mind map's groups. Each view keeps its choices under its own keys
// and in its own shape (a `ChoiceStore`), so what people chose before stays chosen.

import { useState } from "react";

/** The ids the viewer collapsed or expanded by hand; every other id follows the view's default. */
export interface CollapseChoices {
  readonly collapsed: readonly string[];
  readonly expanded: readonly string[];
}

/** No choice made. */
export const NO_CHOICES: CollapseChoices = Object.freeze({ collapsed: [], expanded: [] });

/** Where a view keeps a workspace's choices in this browser. */
export interface ChoiceStore {
  /** The stored choices; none when nothing (or nothing readable) is stored, or storage is blocked. */
  load: (wsId: string) => CollapseChoices;
  /** Remembers the choices (not at all in a private window). */
  save: (wsId: string, choices: CollapseChoices) => void;
}

/** Whether a stored value is a list of ids. */
export function isIdList(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((x) => typeof x === "string");
}

/** The JSON value stored under `key`; null when nothing (or nothing readable) is stored, or storage is blocked. */
export function readStored(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) || "null");
  } catch {
    return null; // unreadable or blocked storage: as if nothing were stored
  }
}

/** Stores `value` as JSON under `key` (not at all in a private window). */
export function writeStored(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* private window: not remembered */
  }
}

/** The choices after the viewer collapses (or expands) these ids by hand: each is listed once, under its latest choice. */
export function chooseCollapse(choices: CollapseChoices, ids: readonly string[], collapse: boolean): CollapseChoices {
  const picked = new Set(ids);
  const others = (list: readonly string[]): string[] => list.filter((x) => !picked.has(x));
  return collapse
    ? { collapsed: [...others(choices.collapsed), ...ids], expanded: others(choices.expanded) }
    : { collapsed: others(choices.collapsed), expanded: [...others(choices.expanded), ...ids] };
}

/** A view's collapse choices for one workspace, and how the viewer changes them. */
export interface CollapseChoiceState {
  choices: CollapseChoices;
  /** Collapse (or expand) these ids by hand, remembered in this browser. */
  choose: (ids: readonly string[], collapse: boolean) => void;
}

/** The viewer's choices for workspace `wsId`, kept in `store` (a module constant); another workspace reads its own. */
export function useCollapseChoices(wsId: string, store: ChoiceStore): CollapseChoiceState {
  const [kept, setKept] = useState(() => ({ wsId, choices: store.load(wsId) }));
  let current = kept;
  if (kept.wsId !== wsId) {
    // Another workspace: read its choices once, while rendering, rather than drawing the last one's first.
    current = { wsId, choices: store.load(wsId) };
    setKept(current);
  }
  const choose = (ids: readonly string[], collapse: boolean): void => {
    const next = chooseCollapse(current.choices, ids, collapse);
    store.save(wsId, next);
    setKept({ wsId, choices: next });
  };
  return { choices: current.choices, choose };
}
