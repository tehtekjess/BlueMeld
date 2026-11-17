import { useMemo, useState } from "react";
import type { ChartData } from "@shared/types";
import type { ChartSelection } from "./chartTypes";
import type { ChartView } from "./model";
import { searchChart, type SearchResult } from "./search";

/** The search box's results, and stepping through them. */
export interface Find {
  result: SearchResult | null;
  /** Where the hit last gone to is in the hits now (0-based), or -1 before the first (or once it is gone). */
  at: number;
  /** Goes to the next hit, or the previous one with `back`, round and round. */
  step: (back: boolean) => void;
  /** Starts again from the first hit (the search changed). */
  reset: () => void;
}

/** What `search` finds on the view; stepping reveals each hit in turn (`reveal`). */
export function useFind({
  view,
  data,
  search,
  reveal,
}: {
  view: ChartView | null;
  data: ChartData | undefined;
  search: string;
  reveal: (sel: ChartSelection) => void;
}): Find {
  const result = useMemo(() => (view && data ? searchChart(view, data, search) : null), [view, data, search]);
  // the hit last gone to, by its id: going to one can open a group and change where it is in the list
  const [last, setLast] = useState<string | null>(null);
  const hits = result?.hits ?? [];
  const at = last === null ? -1 : hits.findIndex((h) => h.id === last);
  const step = (back: boolean): void => {
    if (!hits.length) return;
    let next = (at + 1) % hits.length;
    if (back) next = at <= 0 ? hits.length - 1 : at - 1;
    const hit = hits[next];
    if (!hit) return;
    setLast(hit.id);
    reveal({ kind: hit.kind, id: hit.id });
  };
  return { result, at, step, reset: () => setLast(null) };
}
