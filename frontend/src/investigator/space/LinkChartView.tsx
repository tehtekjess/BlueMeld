import { useRef, useState, type ReactElement } from "react";
import { useLabels } from "@shared/auth";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import { CampaignReplayOverlay } from "./linkchart/CampaignReplayOverlay";
import { ChartBanners } from "./linkchart/ChartBanners";
import { buildChartCtx } from "./linkchart/chartCtx";
import { ChartLegend } from "./linkchart/ChartLegend";
import { ChartSidePanel } from "./linkchart/ChartSidePanel";
import { useChartSettings, type ChartSettings } from "./linkchart/chartStorage";
import { ChartToolbar } from "./linkchart/ChartToolbar";
import { ChartZoomControls } from "./linkchart/ChartZoomControls";
import type { LinkChartCallbacks } from "./linkchart/chartTypes";
import type { LinkChart } from "./linkchart/LinkChart";
import type { ChartView } from "./linkchart/model";
import { useChartActions, useRefreshChart, type CampaignReplay } from "./linkchart/useChartActions";
import { useChartData, type ChartDataState } from "./linkchart/useChartData";
import { useChartView, useViewOptions } from "./linkchart/useChartView";
import { useFind } from "./linkchart/useFind";
import { fitSoon, useLinkChartCanvas } from "./linkchart/useLinkChartCanvas";
import { usePanelState, type PanelState } from "./linkchart/usePanelState";
import { usePins, type PinsState } from "./linkchart/usePins";
import { useReveal, useVisitExpansions, type Reveal } from "./linkchart/useReveal";
import { useReplayNotice } from "./useReplayNotice";
import "./linkchart/linkchart.css";
import "./linkchart/linkchart-chart.css";
import "./linkchart/linkchart-panel.css";

/** What the canvas reports, wired to the page's state. */
function canvasCallbacks(
  view: ChartView | null,
  {
    panel,
    pins,
    settings,
    reveal,
  }: { panel: PanelState; pins: PinsState; settings: ChartSettings; reveal: Reveal["reveal"] },
): LinkChartCallbacks {
  return {
    onSelect: panel.select,
    onGoTo: reveal,
    onPin: pins.pin,
    onUnpin: pins.unpin,
    onExpand: (id) => {
      // collapsed by the viewer or by the size budget: expand it (a closed campaign only selects)
      const g = view?.groups.find((x) => x.id === id);
      if (g?.collapsed && !g.closed) settings.setCollapsedFor(id, false);
      else panel.setSel({ kind: "group", id });
    },
    onQuestions: panel.showQuestions,
  };
}

/** Over the canvas: a spinner while the chart loads, why it failed with Try again, or that there are no boards yet. */
function CanvasStates({ chart, investigations }: { chart: ChartDataState; investigations: string }): ReactElement {
  return (
    <>
      {chart.loading && (
        <div className="lc-fill">
          <Loading />
        </div>
      )}
      {chart.loadError && (
        <div className="lc-fill">
          <LoadError error={chart.loadError} onRetry={chart.retry} title="Could not load the mind map" />
        </div>
      )}
      {chart.data && !chart.data.boards.length && (
        <div className="lc-fill">
          <Empty title={`No ${investigations} yet`}>
            Boards appear here, joined through the observables they share.
          </Empty>
        </div>
      )}
    </>
  );
}

/** The mind map, as a link chart: what connects the team's boards, and what they think it means. */
export function LinkChartView({
  wsId,
  onReplayChange,
}: {
  wsId: string;
  onReplayChange?: (open: boolean) => void;
}): ReactElement {
  const investigations = (useLabels().investigations || "investigations").toLowerCase();
  const chart = useChartData(wsId);
  const { settings, openForVisit } = useVisitExpansions(useChartSettings(wsId));
  const options = useViewOptions(wsId);
  const panel = usePanelState();
  const refresh = useRefreshChart(wsId);
  const readOnly = !!chart.at;
  const pins = usePins({ wsId, data: chart.data, readOnly, refresh });
  const [replay, setReplay] = useState<CampaignReplay | null>(null);
  useReplayNotice(!!replay, onReplayChange);
  const view = useChartView(chart, settings, options);
  const chartRef = useRef<LinkChart | null>(null);
  const { goTo, reveal } = useReveal({ view, panel, openForVisit, chartRef });
  const find = useFind({ view, data: chart.data, search: options.search, reveal });
  const { hostRef } = useLinkChartCanvas({
    chartRef,
    view,
    pins: pins.pins,
    readOnly,
    sel: panel.sel,
    found: find.result,
    goTo,
    callbacks: canvasCallbacks(view, { panel, pins, settings, reveal }),
    noun: investigations,
  });
  const actions = useChartActions({
    wsId,
    data: chart.data,
    panel,
    options,
    settings,
    chartRef,
    refresh,
    setReplay,
    reveal,
  });
  const { data } = chart;
  const ctx =
    data && view
      ? buildChartCtx(
          { wsId, data, view, readOnly, collapsed: settings.collapsed, questions: chart.questions },
          actions,
        )
      : null;

  return (
    <div className="lc">
      <ChartToolbar
        options={options}
        find={find}
        scope={settings.scope}
        setScope={settings.setScope}
        pinned={Object.keys(pins.pins).length}
        readOnly={readOnly}
        onReleasePins={pins.releaseAll}
        asOf={chart}
      />
      <div className="lc-stage">
        <div className="lc-canvas">
          <div ref={hostRef} className="lc-fill" />
          <CanvasStates chart={chart} investigations={investigations} />
          <ChartBanners
            atDay={chart.atDay}
            onBackToToday={() => chart.setDayIdx(null)}
            focus={options.focus}
            onClearFocus={() => {
              options.setFocus(null);
              fitSoon(chartRef);
            }}
            data={data}
            view={view}
          />
          <ChartZoomControls chartRef={chartRef} />
          <ChartLegend />
        </div>
        <ChartSidePanel
          ctx={ctx}
          panel={panel}
          questions={chart.questions.data}
          loadError={chart.loadError}
          onRetry={chart.retry}
        />
      </div>
      {replay && <CampaignReplayOverlay wsId={wsId} replay={replay} onClose={() => setReplay(null)} />}
    </div>
  );
}
