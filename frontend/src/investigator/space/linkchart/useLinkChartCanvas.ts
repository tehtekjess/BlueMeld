import { useEffect, useRef, type RefObject } from "react";
import type { ChartSelection, LinkChartCallbacks, Pins } from "./chartTypes";
import { LinkChart } from "./LinkChart";
import type { ChartView } from "./model";
import type { SearchResult } from "./search";
import type { GoTo } from "./useReveal";

interface CanvasInput {
  /** Holds the canvas while it is mounted. */
  chartRef: RefObject<LinkChart | null>;
  view: ChartView | null;
  pins: Pins;
  /** "As of" a past date: a double-click doesn't release a pin. */
  readOnly: boolean;
  sel: ChartSelection | null;
  /** What the search found; null with no search. */
  found: SearchResult | null;
  /** Where to take the camera once it is drawn. */
  goTo: GoTo | null;
  /** Read when the chart calls back, so they may change on every render. */
  callbacks: LinkChartCallbacks;
  /** The organization's word for investigations, plural and lower case: it names the chart. */
  noun: string;
}

/** The link chart canvas mounted in `hostRef`, kept in step with the view, selection and search, and taking the camera where asked. */
export function useLinkChartCanvas({
  chartRef,
  view,
  pins,
  readOnly,
  sel,
  found,
  goTo,
  callbacks,
  noun,
}: CanvasInput): {
  hostRef: RefObject<HTMLDivElement | null>;
} {
  const hostRef = useRef<HTMLDivElement>(null);
  // The canvas is built once; it calls back through this ref to the latest callbacks.
  const cb = useRef(callbacks);
  cb.current = callbacks;
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const c = new LinkChart(host, {
      onSelect: (s) => cb.current.onSelect(s),
      onGoTo: (s, focus) => cb.current.onGoTo(s, focus),
      onPin: (id, x, y) => cb.current.onPin(id, x, y),
      onUnpin: (id) => cb.current.onUnpin(id),
      onExpand: (id) => cb.current.onExpand(id),
      onQuestions: (k) => cb.current.onQuestions(k),
    });
    chartRef.current = c;
    return () => {
      c.destroy();
      chartRef.current = null;
    };
  }, [chartRef]);
  useEffect(() => chartRef.current?.setNoun(noun), [chartRef, noun]);
  // The first view settles at once; later ones animate from where the nodes were.
  const drawn = useRef(false);
  useEffect(() => {
    const chart = chartRef.current;
    if (!view || !chart) return;
    chart.setReadOnly(readOnly);
    chart.setView(view, pins, drawn.current);
    drawn.current = true;
  }, [chartRef, view, pins, readOnly]);
  useEffect(() => chartRef.current?.setSelected(sel), [chartRef, sel, view]);
  useEffect(() => chartRef.current?.setMatches(found?.bright ?? null, found?.inside), [chartRef, found, view]);
  // after the view is drawn: a group opened to show it is drawn on the next view; when that one
  // doesn't draw it either (a focus hides it), the request lapses, rather than firing on some later view
  const went = useRef(0);
  const tries = useRef({ seq: 0, views: 0 });
  useEffect(() => {
    if (!view || !goTo || goTo.seq === went.current) return;
    if (chartRef.current?.centerOn(goTo.id, goTo.focus)) {
      went.current = goTo.seq;
      return;
    }
    if (tries.current.seq !== goTo.seq) tries.current = { seq: goTo.seq, views: 0 };
    tries.current.views += 1;
    if (tries.current.views > 1) went.current = goTo.seq;
  }, [chartRef, view, goTo]);
  return { hostRef };
}

/** Settles the next view at once and fits the chart to it two frames later, once it is drawn (after a focus change). */
export function fitSoon(chartRef: RefObject<LinkChart | null>): void {
  chartRef.current?.settleNext();
  requestAnimationFrame(() => requestAnimationFrame(() => chartRef.current?.fit(true)));
}
