// The right pane: its tabs and the open tab's content.
import type { ReactElement } from "react";
import { PanelRightClose } from "lucide-react";
import type { SideTab } from "../ctx";
import { FILE_ACCEPT } from "../constants";
import { EventsTab } from "../side/EventsTab";
import { EvidenceTab } from "../side/EvidenceTab";
import { ObservablesTab } from "../side/ObservablesTab";
import { PaneStrip } from "../side/PaneStrip";
import { SideTabs } from "../side/SideTabs";
import { SummaryTab } from "../side/SummaryTab";
import { SystemsTab } from "../side/SystemsTab";
import { TTPTab } from "../side/TTPTab";
import type { BoardActions } from "./boardActions";
import type { BoardPage } from "./useBoardPage";

export interface BoardSidePaneProps {
  page: BoardPage;
  actions: BoardActions;
}

/** Each tab's content. */
const PANES: Readonly<Record<SideTab, (p: BoardSidePaneProps) => ReactElement>> = {
  summary: ({ page }) => (
    <SummaryTab
      onHypothesis={() => page.setModal({ t: "hypothesis" })}
      onLink={() => page.setModal({ t: "link" })}
      onAction={(preset) => page.setModal({ t: "action", preset })}
      onResubmit={(ar) => page.setModal({ t: "resubmit", ar })}
      onGold={() => page.setModal({ t: "gold", cardId: page.cursor.selected })}
      onCheck={() => page.setModal({ t: "check" })}
      cards={page.cards}
    />
  ),
  events: ({ actions }) => <EventsTab onSuggest={actions.suggestFromPane} />,
  ttp: () => <TTPTab />,
  observables: ({ page }) => (
    <ObservablesTab onAdd={page.tagging.tagValueAt} onFindings={() => page.setModal({ t: "findings" })} />
  ),
  systems: () => <SystemsTab />,
  evidence: ({ page }) => (
    <EvidenceTab
      onUpload={() => page.composer.current?.pickFile(FILE_ACCEPT)}
      onFindings={() => page.setModal({ t: "findings" })}
    />
  ),
};

/** The open tab's content, wherever the pane is. */
export function PaneContent(props: BoardSidePaneProps): ReactElement {
  return <div className="side-scroll">{PANES[props.page.tab](props)}</div>;
}

export function BoardSidePane(props: BoardSidePaneProps): ReactElement {
  const { tab, setTab, pane } = props.page;
  if (pane.place !== "board")
    return (
      <PaneStrip
        tab={tab}
        onTab={setTab}
        detached={pane.place === "window"}
        onOpen={pane.place === "window" ? pane.putBack : pane.unfold}
        onDetach={pane.detach}
      />
    );
  const hide = "Hide the details (0)";
  return (
    <aside className="side-pane" aria-label="Investigation details">
      <SideTabs
        tab={tab}
        onTab={setTab}
        end={
          <button type="button" className="pane-hide" onClick={pane.fold} title={hide} aria-label={hide}>
            <PanelRightClose size={16} />
          </button>
        }
      />
      <PaneContent {...props} />
    </aside>
  );
}
