import { useMemo, useRef, useState, type RefObject } from "react";
import type { ChartSettings } from "./chartStorage";
import type { ChartSelection } from "./chartTypes";
import type { LinkChart } from "./LinkChart";
import type { ChartView } from "./model";
import type { PanelState } from "./usePanelState";

/** Where the camera goes once that view is drawn: a node, a collapsed group's card, or an expanded group. */
export interface GoTo {
  id: string;
  /** Counts the requests, so going to the same item twice goes twice. */
  seq: number;
  /** The keyboard focus goes there too. */
  focus: boolean;
}

/** Going to something picked in the side panel or found by the search. */
export interface Reveal {
  goTo: GoTo | null;
  /**
   * Selects `sel` and takes the camera to it (and the keyboard focus, with `focus`). A board or
   * observable folded into a collapsed group opens that group first, for this visit; in a closed
   * campaign, which stays collapsed, the campaign is selected instead.
   */
  reveal: (sel: ChartSelection, focus?: boolean) => void;
}

/**
 * The viewer's chart settings with the groups opened to show something found or picked this visit:
 * open over the viewer's own collapse and the size budget, but not remembered (stepping through a
 * search would otherwise leave every group it passed open on later visits). Collapsing or expanding
 * a group by hand takes it back to the viewer's own choice.
 */
export function useVisitExpansions(stored: ChartSettings): {
  settings: ChartSettings;
  openForVisit: (groupId: string) => void;
} {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const collapsed = useMemo(
    () => new Set([...stored.collapsed].filter((id) => !open.has(id))),
    [stored.collapsed, open],
  );
  const expanded = useMemo(() => new Set([...stored.expanded, ...open]), [stored.expanded, open]);
  const settings: ChartSettings = {
    ...stored,
    collapsed,
    expanded,
    setCollapsedFor: (id, on) => {
      setOpen((prev) => new Set([...prev].filter((x) => x !== id)));
      stored.setCollapsedFor(id, on);
    },
  };
  return { settings, openForVisit: (id) => setOpen((prev) => new Set(prev).add(id)) };
}

/** The reveal of the chart page. */
export function useReveal({
  view,
  panel,
  openForVisit,
  chartRef,
}: {
  view: ChartView | null;
  panel: PanelState;
  openForVisit: (groupId: string) => void;
  chartRef: RefObject<LinkChart | null>;
}): Reveal {
  const [goTo, setGoTo] = useState<GoTo | null>(null);
  const seq = useRef(0);
  const reveal = (sel: ChartSelection, focus = false): void => {
    const go = (id: string): void => {
      seq.current += 1;
      setGoTo({ id, seq: seq.current, focus });
    };
    const drawn = !!view && (view.nodes.some((n) => n.id === sel.id) || view.groups.some((g) => g.id === sel.id));
    const holder = view?.groups.find((g) => g.collapsed && g.members.includes(sel.id));
    if (drawn && sel.kind !== "suggestion") {
      panel.select(sel);
      go(sel.id);
      return;
    }
    if (!holder) {
      // a suggestion has no place of its own; something not on the chart in this view: the panel says so
      panel.select(sel);
      return;
    }
    if (holder.closed) {
      panel.select({ kind: "group", id: holder.id });
      go(holder.id);
      return;
    }
    chartRef.current?.settleNext();
    openForVisit(holder.id);
    panel.select(sel);
    go(sel.id);
  };
  return { goTo, reveal };
}
