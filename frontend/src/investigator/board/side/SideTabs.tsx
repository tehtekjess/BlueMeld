// The side pane's tabs: Summary · Events · TTP reports · Observables · Systems · Evidence.
import type { ReactElement, ReactNode } from "react";
import { Tabs, type TabItem } from "@shared/ui/Tabs";
import { useEvents, useEvidence, useObservables } from "../../data";
import { useBoardCtx, type SideTab } from "../ctx";

export interface SideTabsProps {
  tab: SideTab;
  onTab: (t: SideTab) => void;
  /** What stands at the end of the tabs: hide the pane, open it in a window, put it back. */
  end?: ReactNode;
}

/** The tabs' names, with counts of events, TTP reports, observables, and evidence. */
export function useSideTabItems(): TabItem<SideTab>[] {
  const b = useBoardCtx();
  const events = useEvents(b.invId);
  const obs = useObservables(b.invId);
  const evidence = useEvidence(b.invId);
  return [
    { value: "summary", label: "Summary" },
    { value: "events", label: "Events", count: events.data?.length, term: "event" },
    { value: "ttp", label: "TTP reports", count: b.board.ttp_counts.total, term: "ttp_report" },
    { value: "observables", label: "Observables", count: obs.data?.length, term: "observable" },
    { value: "systems", label: "Systems", term: "system" },
    { value: "evidence", label: "Evidence", count: evidence.data?.length, term: "evidence" },
  ];
}

/** The tabs; each but Summary explains its term on hover and focus. */
export function SideTabs({ tab, onTab, end }: SideTabsProps): ReactElement {
  const items = useSideTabItems();
  return (
    <div className="side-tabs">
      <Tabs value={tab} onChange={onTab} overflow="menu" tabs={items} />
      {end}
    </div>
  );
}
