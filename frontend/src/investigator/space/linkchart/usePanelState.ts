import { useState } from "react";
import type { ChartSelection } from "./chartTypes";

export type PanelTab = "overview" | "questions";

/** The side panel: what is selected, which tab shows, and the questions tab's anchor and Ask form. */
export interface PanelState {
  sel: ChartSelection | null;
  setSel: (s: ChartSelection | null) => void;
  tab: PanelTab;
  setTab: (t: PanelTab) => void;
  /** The questions tab shows only the questions about this anchor key; empty for all. */
  qAnchor: string;
  setQAnchor: (a: string) => void;
  /** The anchor the Ask form is open for, or null when it is closed. */
  asking: string | null;
  setAsking: (a: string | null) => void;
  /** Selects an item (or nothing) and shows its details. */
  select: (s: ChartSelection | null) => void;
  /** Shows the questions about `anchor` (empty for all). */
  showQuestions: (anchor: string) => void;
  /** Opens the Ask form about `anchor`. */
  ask: (anchor: string) => void;
  /** Back to the Overview/Details tab, showing every question next time. */
  showOverview: () => void;
}

/** The side panel's state and the moves between its tabs. */
export function usePanelState(): PanelState {
  const [sel, setSel] = useState<ChartSelection | null>(null);
  const [tab, setTab] = useState<PanelTab>("overview");
  const [qAnchor, setQAnchor] = useState("");
  const [asking, setAsking] = useState<string | null>(null);
  return {
    sel,
    setSel,
    tab,
    setTab,
    qAnchor,
    setQAnchor,
    asking,
    setAsking,
    select: (s) => {
      setSel(s);
      setTab("overview");
    },
    showQuestions: (anchor) => {
      setQAnchor(anchor);
      setTab("questions");
    },
    ask: (anchor) => {
      setQAnchor(anchor);
      setAsking(anchor);
      setTab("questions");
    },
    showOverview: () => {
      setTab("overview");
      setQAnchor("");
    },
  };
}
