import { useMemo, useState } from "react";
import type { ChartSettings } from "./chartStorage";
import { stampVisit } from "./chartStorage";
import { buildView, type ChartView, type ViewSettings } from "./model";
import type { ChartDataState } from "./useChartData";

/** Above this many nodes, the chart collapses its largest groups. */
const NODE_BUDGET = 150;

/** How the viewer is looking at the chart in this visit: search, suggestions, what's new, focus. */
export interface ViewOptions {
  search: string;
  setSearch: (v: string) => void;
  showSugg: boolean;
  setShowSugg: (on: boolean) => void;
  showNew: boolean;
  setShowNew: (on: boolean) => void;
  /** When the viewer last opened this chart (ISO time), or null on a first visit. */
  prevVisit: string | null;
  focus: ViewSettings["focus"];
  setFocus: (f: ViewSettings["focus"]) => void;
}

/** This visit's view options; opening the chart stamps the visit. */
export function useViewOptions(wsId: string): ViewOptions {
  const [showSugg, setShowSugg] = useState(true);
  const [showNew, setShowNew] = useState(false);
  const [prevVisit] = useState(() => stampVisit(wsId));
  const [focus, setFocus] = useState<ViewSettings["focus"]>(null);
  const [search, setSearch] = useState("");
  return { search, setSearch, showSugg, setShowSugg, showNew, setShowNew, prevVisit, focus, setFocus };
}

/** What to draw: the chart data under the viewer's settings (no suggestions in the past). */
export function useChartView(chart: ChartDataState, settings: ChartSettings, options: ViewOptions): ChartView | null {
  const { data, at } = chart;
  const { scope, collapsed, expanded } = settings;
  const { focus, showSugg, showNew, prevVisit } = options;
  return useMemo(
    () =>
      data
        ? buildView(data, {
            scope,
            collapsed,
            expanded,
            focus,
            showSuggestions: showSugg && !at,
            newSince: showNew ? prevVisit : null,
            budget: NODE_BUDGET,
          })
        : null,
    [data, scope, collapsed, expanded, focus, showSugg, at, showNew, prevVisit],
  );
}
