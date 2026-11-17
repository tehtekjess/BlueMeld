import type { ReactElement } from "react";
import { checksOf } from "@shared/board/checks";
import type { ManagementInvestigation } from "@shared/types";
import { Tabs } from "@shared/ui/Tabs";
import { LiveChecks } from "./LiveChecks";
import { LiveDetails } from "./LiveDetails";
import { LiveEvidence } from "./LiveEvidence";
import { LiveStream } from "./LiveStream";
import { LiveTimeline } from "./LiveTimeline";

export type LiveTab = "stream" | "timeline" | "checks" | "details" | "evidence";

interface LiveTabsProps {
  data: ManagementInvestigation;
  tab: LiveTab;
  onTab: (tab: LiveTab) => void;
  /** Opens a suggestion about one detail; absent when no report has reached Management. */
  onSuggest?: (observableId: string) => void;
}

/** The live investigation's activity, timeline, checks, details and evidence, one tab at a time. */
export function LiveTabs({ data, tab, onTab, onSuggest }: LiveTabsProps): ReactElement {
  return (
    <>
      <Tabs<LiveTab>
        value={tab}
        onChange={onTab}
        tabs={[
          { value: "stream", label: "Activity", count: data.cards.length },
          { value: "timeline", label: "Timeline", count: data.events.length },
          { value: "checks", label: "Checks", count: checksOf(data.cards).length },
          { value: "details", label: "Indicators and details", count: data.observables.length },
          { value: "evidence", label: "Evidence", count: data.evidence.length },
        ]}
      />
      {tab === "stream" && <LiveStream data={data} />}
      {tab === "timeline" && <LiveTimeline events={data.events} />}
      {tab === "checks" && <LiveChecks cards={data.cards} />}
      {tab === "details" && <LiveDetails data={data} onSuggest={onSuggest} />}
      {tab === "evidence" && <LiveEvidence evidence={data.evidence} />}
    </>
  );
}
