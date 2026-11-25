import type { ReactElement } from "react";
import type { QueryLike } from "@shared/ui/QueryState";
import { Tabs } from "@shared/ui/Tabs";
import type { ActionRequest, BoardHeader } from "@shared/types";
import { EventList } from "../common/stream/EventList";
import { EvidenceList } from "../common/stream/EvidenceList";
import { ObservableList } from "../common/stream/ObservableList";
import { OPEN_ACTION_STATUSES } from "../constants";
import { ActionsTab } from "./ActionsTab";
import { SummaryTab } from "./SummaryTab";
import { TtpList } from "./TtpList";

/** The side panel's tabs. */
export type SideTab = "ttp" | "events" | "observables" | "evidence" | "actions" | "summary";

interface ReaderSideProps {
  invId: string;
  tab: SideTab;
  onTab: (tab: SideTab) => void;
  h: BoardHeader;
  /** The board's TTP report count, while it is known. */
  ttpCount: number | undefined;
  /** The board's action requests. */
  actions: QueryLike<ActionRequest[]>;
  /** Opens an observable's dialog. */
  onObservable: (observableId: string) => void;
}

/** The reader's side panel: the board's reports, events, observables, evidence, actions and summary. */
export function ReaderSide({ invId, tab, onTab, h, ttpCount, actions, onObservable }: ReaderSideProps): ReactElement {
  const pending = (actions.data ?? []).filter((a) => OPEN_ACTION_STATUSES.includes(a.status)).length;
  return (
    <aside className="reader-side">
      <div className="reader-tabs">
        <Tabs
          value={tab}
          onChange={onTab}
          overflow="menu"
          tabs={[
            { value: "ttp", label: "TTP reports", count: ttpCount },
            { value: "events", label: "Events" },
            { value: "observables", label: "Observables" },
            { value: "evidence", label: "Evidence" },
            { value: "actions", label: "Actions", count: pending || undefined },
            { value: "summary", label: "Summary" },
          ]}
        />
      </div>
      <div className="reader-side-body">
        {tab === "ttp" && <TtpList invId={invId} />}
        {tab === "events" && <EventList invId={invId} />}
        {tab === "observables" && <ObservableList invId={invId} onOpen={(o) => onObservable(o.observable_id)} />}
        {tab === "evidence" && <EvidenceList invId={invId} />}
        {tab === "actions" && <ActionsTab actions={actions} />}
        {tab === "summary" && <SummaryTab h={h} />}
      </div>
    </aside>
  );
}
