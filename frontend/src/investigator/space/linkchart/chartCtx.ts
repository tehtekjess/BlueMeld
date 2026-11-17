// The side panel's context: the chart data and the view drawn from it, lookups over them, and
// what the panels can ask the chart page to do.

import type { UseQueryResult } from "@tanstack/react-query";
import type { Campaign, ChartBoard, ChartData, ChartObservable, Question } from "@shared/types";
import type { QueryLike } from "@shared/ui/QueryState";
import type { ChartSelection } from "./chartTypes";
import type { ChartView, ViewSettings } from "./model";

/** What the side panels read and can do. Built afresh on every render of the chart page. */
export interface ChartCtx {
  wsId: string;
  data: ChartData;
  view: ChartView;
  /** "As of" a past date: nothing can be changed. */
  readOnly: boolean;
  boards: Map<string, ChartBoard>;
  obs: Map<string, ChartObservable>;
  campaigns: Map<string, Campaign>;
  collapsed: Set<string>;
  questions: Question[];
  questionsLoading?: boolean; // the questions have not loaded yet
  questionsError?: unknown; // the questions failed to load
  retryQuestions?: () => void;
  select: (sel: ChartSelection | null) => void;
  focus: (f: NonNullable<ViewSettings["focus"]>) => void;
  setCollapsed: (groupId: string, on: boolean) => void;
  showEverything: () => void;
  openBoard: (id: string) => void;
  openAttack: (campaignId: string) => void;
  replay: (campaignId: string) => void;
  /** Reloads the chart and the questions; settles once they have reloaded, so a button can stay busy
   * until the screen shows its change. */
  refresh: () => Promise<void>;
  showQuestions: (anchor: string) => void;
  ask: (anchor: string) => void;
}

/** What the side panels can ask the chart page to do. */
export type ChartActions = Pick<
  ChartCtx,
  | "select"
  | "focus"
  | "setCollapsed"
  | "showEverything"
  | "openBoard"
  | "openAttack"
  | "replay"
  | "refresh"
  | "showQuestions"
  | "ask"
>;

/** What the panels read, besides the lookups built from it. */
interface CtxBase {
  wsId: string;
  data: ChartData;
  view: ChartView;
  readOnly: boolean;
  collapsed: Set<string>;
  questions: UseQueryResult<Question[]>;
}

/** The panels' context: the data, lookups over it, the questions, and the page's actions. */
export function buildChartCtx(
  { wsId, data, view, readOnly, collapsed, questions }: CtxBase,
  actions: ChartActions,
): ChartCtx {
  return {
    wsId,
    data,
    view,
    readOnly,
    boards: new Map(data.boards.map((b) => [b.id, b])),
    obs: new Map(data.observables.map((o) => [o.id, o])),
    campaigns: new Map(data.campaigns.map((c) => [c.id, c])),
    collapsed,
    questions: questions.data ?? [],
    questionsLoading: questions.data === undefined && !questions.isError,
    questionsError: questions.data ? null : questions.error,
    retryQuestions: () => {
      void questions.refetch();
    },
    ...actions,
  };
}

/** The team's questions as a query for `QueryView`/`QueryState`: no data while they load or after a failed load. */
export function questionsQuery(ctx: ChartCtx): QueryLike<Question[]> {
  const failed = !!ctx.questionsError;
  return {
    data: ctx.questionsLoading || failed ? undefined : ctx.questions,
    isError: failed,
    error: ctx.questionsError,
    refetch: () => {
      ctx.retryQuestions?.();
      return Promise.resolve();
    },
  };
}
