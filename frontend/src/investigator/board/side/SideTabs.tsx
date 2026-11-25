// The side pane's tabs: Summary · Events · TTP reports · Observables · Systems · Evidence.
import type { ReactElement } from "react";
import { Tabs } from "@shared/ui/Tabs";
import { useEvents, useEvidence, useObservables } from "../../data";
import { useBoardCtx, type SideTab } from "../ctx";

export interface SideTabsProps {
  tab: SideTab;
  onTab: (t: SideTab) => void;
}

/** The tabs, with counts of events, TTP reports, observables, and evidence; each but Summary explains its
 * term on hover and focus. */
export function SideTabs({ tab, onTab }: SideTabsProps): ReactElement {
  const b = useBoardCtx();
  const events = useEvents(b.invId);
  const obs = useObservables(b.invId);
  const evidence = useEvidence(b.invId);
  return (
    <div className="side-tabs">
      <Tabs
        value={tab}
        onChange={onTab}
        overflow="menu"
        tabs={[
          { value: "summary", label: "Summary" },
          { value: "events", label: "Events", count: events.data?.length, term: "event" },
          { value: "ttp", label: "TTP reports", count: b.board.ttp_counts.total, term: "ttp_report" },
          { value: "observables", label: "Observables", count: obs.data?.length, term: "observable" },
          { value: "systems", label: "Systems", term: "system" },
          { value: "evidence", label: "Evidence", count: evidence.data?.length, term: "evidence" },
        ]}
      />
    </div>
  );
}
