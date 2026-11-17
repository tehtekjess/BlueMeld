import type { RefObject } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "@shared/api";
import { toastError } from "@shared/toast";
import type { ChartData, Keyframes } from "@shared/types";
import { qk } from "../../data";
import type { ChartActions } from "./chartCtx";
import type { ChartSettings } from "./chartStorage";
import type { ChartSelection } from "./chartTypes";
import type { LinkChart } from "./LinkChart";
import { questionKeys } from "./questions/questionKeys";
import { fitSoon } from "./useLinkChartCanvas";
import type { ViewOptions } from "./useChartView";
import type { PanelState } from "./usePanelState";

/** A campaign replay loaded for the overlay. */
export interface CampaignReplay {
  kf: Keyframes;
  title: string;
}

/** Reloads the chart and the questions after a change; settles once they have reloaded (or failed to). */
export function useRefreshChart(wsId: string): () => Promise<void> {
  const qc = useQueryClient();
  return async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: qk.chart(wsId) }),
      qc.invalidateQueries({ queryKey: questionKeys.list(wsId) }),
      qc.invalidateQueries({ queryKey: questionKeys.returned(wsId) }),
    ]);
  };
}

/** The actions of the chart page, wired to its state. */
export function useChartActions({
  wsId,
  data,
  panel,
  options,
  settings,
  chartRef,
  refresh,
  setReplay,
  reveal,
}: {
  wsId: string;
  data: ChartData | undefined;
  panel: PanelState;
  options: ViewOptions;
  settings: ChartSettings;
  chartRef: RefObject<LinkChart | null>;
  refresh: () => Promise<void>;
  setReplay: (r: CampaignReplay | null) => void;
  /** Selects and goes to an item picked in the panel (useReveal). */
  reveal: (sel: ChartSelection) => void;
}): ChartActions {
  const nav = useNavigate();
  const openReplay = async (campaignId: string): Promise<void> => {
    try {
      const kf = await api.get<Keyframes>(`/campaigns/${campaignId}/replay`);
      setReplay({ kf, title: data?.campaigns.find((c) => c.id === campaignId)?.name || "Campaign" });
    } catch (e) {
      toastError(e);
    }
  };
  return {
    select: (sel) => {
      if (sel) reveal(sel);
      else panel.select(null);
    },
    focus: (f) => {
      options.setFocus(f);
      fitSoon(chartRef);
    },
    setCollapsed: settings.setCollapsedFor,
    showEverything: () => settings.setScope("all"),
    openBoard: (id) => {
      void nav(`/w/${wsId}/i/${id}`);
    },
    openAttack: (cid) => {
      void nav(`/w/${wsId}/attack?campaign=${cid}`);
    },
    replay: (campaignId) => {
      void openReplay(campaignId);
    },
    refresh,
    showQuestions: panel.showQuestions,
    ask: panel.ask,
  };
}
