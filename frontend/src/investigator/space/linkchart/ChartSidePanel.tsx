import type { ReactElement } from "react";
import type { Question } from "@shared/types";
import { cx } from "@shared/ui/cx";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import type { ChartCtx } from "./chartCtx";
import { ChartPanel } from "./ChartPanel";
import { QuestionsTab } from "./QuestionsTab";
import type { PanelState } from "./usePanelState";

interface ChartSidePanelProps {
  /** Null until the chart has loaded. */
  ctx: ChartCtx | null;
  panel: PanelState;
  questions: readonly Question[] | undefined;
  loadError: Error | null;
  onRetry: () => void;
}

/** The panel beside the chart: the Overview/Details tab and the Questions tab. */
export function ChartSidePanel({ ctx, panel, questions, loadError, onRetry }: ChartSidePanelProps): ReactElement {
  const openQuestions = (questions ?? []).filter((q) => q.status === "open").length;
  return (
    <aside className="lc-panel" aria-label="Details">
      <div className="lc-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={panel.tab === "overview"}
          className={cx(panel.tab === "overview" && "on")}
          onClick={panel.showOverview}
        >
          {panel.sel ? "Details" : "Overview"}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={panel.tab === "questions"}
          className={cx(panel.tab === "questions" && "on")}
          onClick={() => panel.setTab("questions")}
        >
          Questions{openQuestions > 0 && <span className="count">{openQuestions}</span>}
        </button>
      </div>
      <div className="lc-body">
        <PanelBody ctx={ctx} panel={panel} loadError={loadError} onRetry={onRetry} />
      </div>
    </aside>
  );
}

function PanelBody({ ctx, panel, loadError, onRetry }: Omit<ChartSidePanelProps, "questions">): ReactElement {
  if (!ctx)
    return loadError ? (
      <LoadError error={loadError} onRetry={onRetry} title="Could not load the mind map" />
    ) : (
      <Loading />
    );
  if (panel.tab === "questions")
    return (
      <QuestionsTab
        ctx={ctx}
        anchor={panel.qAnchor}
        setAnchor={panel.setQAnchor}
        asking={panel.asking}
        setAsking={panel.setAsking}
      />
    );
  return <ChartPanel ctx={ctx} sel={panel.sel} />;
}
