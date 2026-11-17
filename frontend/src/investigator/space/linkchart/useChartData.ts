import { useMemo, useState } from "react";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { api } from "@shared/api";
import { endOfUtcDay } from "@shared/format";
import type { ChartData, Question } from "@shared/types";
import { qk } from "../../data";
import { chartDays } from "./days";
import { questionKeys } from "./questions/questionKeys";

/** The chart's data, live or "as of" a past day, and the team's questions. */
export interface ChartDataState {
  /** Every day from the first board to today, for the "as of" slider. */
  days: string[];
  /** The slider's position; null for today. */
  dayIdx: number | null;
  setDayIdx: (i: number | null) => void;
  /** The day the chart is shown "as of"; undefined for today (the live chart). */
  atDay: string | undefined;
  /** The end of `atDay` (UTC) as an ISO time; null for the live chart. */
  at: string | null;
  data: ChartData | undefined;
  questions: UseQueryResult<Question[]>;
  loading: boolean;
  loadError: Error | null;
  retry: () => void;
}

/** Loads workspace `wsId`'s chart (today's, or a past day's) and its questions. */
export function useChartData(wsId: string): ChartDataState {
  const live = useQuery({ queryKey: qk.chart(wsId), queryFn: () => api.get<ChartData>(`/workspaces/${wsId}/chart`) });
  const days = useMemo(() => chartDays(live.data?.range.first ?? null), [live.data?.range.first]);
  const [dayIdx, setDayIdx] = useState<number | null>(null);
  const atDay = dayIdx !== null && dayIdx < days.length - 1 ? days[dayIdx] : undefined;
  const at = atDay ? endOfUtcDay(atDay) : null;
  const past = useQuery({
    queryKey: [...qk.chart(wsId), at],
    queryFn: () => api.get<ChartData>(`/workspaces/${wsId}/chart?at=${encodeURIComponent(at ?? "")}`),
    enabled: !!at,
  });
  const data = at ? past.data : live.data;
  const questions = useQuery({
    queryKey: questionKeys.list(wsId),
    queryFn: () => api.get<Question[]>(`/workspaces/${wsId}/questions`),
  });
  return { days, dayIdx, setDayIdx, atDay, at, data, questions, ...loadState(live, at ? past : null) };
}

/** Loading, the error to show, and retrying, for the live chart or (when `past` is given) a past day's. */
function loadState(
  live: UseQueryResult<ChartData>,
  past: UseQueryResult<ChartData> | null,
): Pick<ChartDataState, "loading" | "loadError" | "retry"> {
  const shown = past ?? live;
  return {
    loading: live.isLoading || !!past?.isLoading,
    // a failed refetch keeps the chart it has
    loadError: shown.data ? null : shown.error,
    retry: () => {
      void shown.refetch();
    },
  };
}
