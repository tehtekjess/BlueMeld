// How the TTP drawer shows an editable report: step by step or as the full form, and, step by step,
// the step it is on and where the focus goes when a step shows.
import { useCallback, useState } from "react";
import { useAdvancedTools } from "@shared/useAdvancedTools";
import type { Gap, LiveGap, TTPReport } from "@shared/types";
import { firstOpenStep, type StepKey } from "./steps";

const VIEW_KEY = "bluemeld.ttp.view";

export type ReportView = "steps" | "form";

const VIEWS: readonly ReportView[] = ["steps", "form"];

function storedView(): ReportView | null {
  try {
    const v = localStorage.getItem(VIEW_KEY);
    return VIEWS.find((x) => x === v) ?? null;
  } catch {
    return null;
  }
}

/** The view the person chose last in this browser; until they choose, steps when they hide the advanced
 * tools and the full form when they show them. Choosing remembers the view (in local storage, when it can). */
export function useReportView(): [ReportView, (v: ReportView) => void] {
  const advanced = useAdvancedTools();
  const [chosen, setChosen] = useState<ReportView | null>(storedView);
  const choose = useCallback((v: ReportView) => {
    setChosen(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* a convenience only */
    }
  }, []);
  return [chosen ?? (advanced ? "form" : "steps"), choose];
}

/** Where the focus goes once a step shows: its title (Back and Next), a gap's field (a gap's link), or
 * the gaps (a refused submit). */
export type StepFocus = { kind: "title" } | { kind: "gap"; gap: LiveGap | Gap } | { kind: "gaps" };

interface StepState {
  /** The report the step belongs to. */
  id: string;
  step: StepKey;
  focus: StepFocus | null;
}

export interface ReportSteps {
  step: StepKey;
  /** Where the focus goes once the step shows, until `focusDone`. */
  focus: StepFocus | null;
  show: (step: StepKey, focus?: StepFocus) => void;
  focusDone: () => void;
}

/** The step report `id` is on: the first step with an open gap once it loads, then the one the person
 * moves to. A refetch or a live update keeps it; another report starts again. */
export function useReportSteps(id: string, t: TTPReport | undefined): ReportSteps {
  const [state, setState] = useState<StepState>({ id: "", step: "technique", focus: null });
  // set while rendering, so the first render with the report already shows its step (and later
  // refetches, which may close that step's gaps, don't move it)
  if (t?.id === id && state.id !== id) setState({ id, step: firstOpenStep(t), focus: null });
  const show = useCallback((step: StepKey, focus: StepFocus | null = null) => setState({ id, step, focus }), [id]);
  const focusDone = useCallback(() => setState((s) => (s.focus ? { ...s, focus: null } : s)), []);
  if (state.id !== id) return { step: "technique", focus: null, show, focusDone };
  return { step: state.step, focus: state.focus, show, focusDone };
}
