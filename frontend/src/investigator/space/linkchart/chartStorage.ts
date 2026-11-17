// The mind map's settings that persist per workspace in this browser: scope, the groups the viewer
// collapsed or expanded, and when they last looked.

import { useMemo, useState } from "react";
import {
  isIdList,
  readStored,
  useCollapseChoices,
  writeStored,
  type ChoiceStore,
  type CollapseChoices,
} from "../collapseChoices";
import type { Scope } from "./model";

/** localStorage keys, per workspace. */
export const chartStorageKeys = {
  scope: (ws: string): string => `bluemeld.chart.scope.${ws}`,
  collapsed: (ws: string): string => `bluemeld.chart.collapsed.${ws}`,
  expanded: (ws: string): string => `bluemeld.chart.expanded.${ws}`,
  visit: (ws: string): string => `bluemeld.chart.visit.${ws}`,
};

/** State kept in localStorage under `key`; `initial` when nothing is stored or storage is blocked. */
export function useStored<T>(key: string, initial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      // written by this hook with the same T, so it is trusted as T
      return raw ? (JSON.parse(raw) as T) : initial;
    } catch {
      return initial;
    }
  });
  const set = (next: T): void => {
    setV(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      /* private window: not remembered */
    }
  };
  return [v, set];
}

/** The previous visit to this team's chart (an ISO time, or null), and a stamp for this one. */
export function stampVisit(wsId: string): string | null {
  const key = chartStorageKeys.visit(wsId);
  try {
    const prev = localStorage.getItem(key);
    localStorage.setItem(key, new Date().toISOString());
    return prev;
  } catch {
    return null;
  }
}

/** The ids stored under `key`; none when nothing (or nothing readable) is stored. */
function storedIds(key: string): readonly string[] {
  const v = readStored(key);
  return isIdList(v) ? v : [];
}

/** The chart's collapse choices: the collapsed and the expanded groups, each a list under its own key per workspace. */
const CHART_COLLAPSE_STORE: ChoiceStore = Object.freeze({
  load: (ws: string) => ({
    collapsed: storedIds(chartStorageKeys.collapsed(ws)),
    expanded: storedIds(chartStorageKeys.expanded(ws)),
  }),
  save: (ws: string, choices: CollapseChoices) => {
    writeStored(chartStorageKeys.collapsed(ws), choices.collapsed);
    writeStored(chartStorageKeys.expanded(ws), choices.expanded);
  },
});

/** The viewer's lasting chart settings. */
export interface ChartSettings {
  scope: Scope;
  setScope: (s: Scope) => void;
  collapsed: Set<string>;
  /** Groups the viewer expanded by hand: the size budget never collapses them. */
  expanded: Set<string>;
  /** Collapses or expands a group by hand. Expanding also wins over the size budget for that group. */
  setCollapsedFor: (id: string, on: boolean) => void;
}

/** The scope and the collapsed and expanded groups of workspace `wsId`, remembered in this browser. */
export function useChartSettings(wsId: string): ChartSettings {
  const [scope, setScope] = useStored<Scope>(chartStorageKeys.scope(wsId), "working");
  const { choices, choose } = useCollapseChoices(wsId, CHART_COLLAPSE_STORE);
  const collapsed = useMemo(() => new Set(choices.collapsed), [choices.collapsed]);
  const expanded = useMemo(() => new Set(choices.expanded), [choices.expanded]);
  const setCollapsedFor = (id: string, on: boolean): void => choose([id], on);
  return { scope, setScope, collapsed, expanded, setCollapsedFor };
}
