// The side pane folded away: its tabs' names written down the board's right edge, each with its count.
import type { ReactElement } from "react";
import { AppWindow, PanelRightOpen, Undo2 } from "lucide-react";
import { cx } from "@shared/ui/cx";
import type { SideTab } from "../ctx";
import { useSideTabItems } from "./SideTabs";

export interface PaneStripProps {
  tab: SideTab;
  onTab: (t: SideTab) => void;
  /** The pane is in a window of its own: the strip says so, and offers to put it back. */
  detached: boolean;
  onOpen: () => void;
  onDetach: () => void;
}

export function PaneStrip({ tab, onTab, detached, onOpen, onDetach }: PaneStripProps): ReactElement {
  const items = useSideTabItems();
  const inWindow = "Open the details in their own window";
  const open = detached ? "Put the details back on the board" : "Show the details (0)";
  return (
    <aside className={cx("pane-strip", detached && "detached")} aria-label="Investigation details">
      <button type="button" className="pane-strip-open" onClick={onOpen} title={open} aria-label={open}>
        {detached ? <Undo2 size={16} /> : <PanelRightOpen size={16} />}
      </button>
      {!detached && (
        <button type="button" className="pane-strip-open" onClick={onDetach} title={inWindow} aria-label={inWindow}>
          <AppWindow size={16} />
        </button>
      )}
      {detached && <span className="pane-strip-note">Detached</span>}
      <div className="pane-strip-tabs" role="tablist" aria-orientation="vertical">
        {items.map((t) => (
          <button
            key={t.value}
            type="button"
            role="tab"
            className={cx("pane-strip-tab", detached && t.value === tab && "active")}
            aria-selected={detached && t.value === tab}
            onClick={() => onTab(t.value)}
          >
            {t.label}
            {t.count !== undefined && <span className="badge">{t.count}</span>}
          </button>
        ))}
      </div>
    </aside>
  );
}
