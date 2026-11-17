import type { ReactElement } from "react";
import { plural } from "@shared/format";
import type { ChartData } from "@shared/types";
import { dayLabel } from "./days";
import type { ChartView, ViewSettings } from "./model";

interface ChartBannersProps {
  /** The day the chart is shown "as of", or undefined for today. */
  atDay: string | undefined;
  onBackToToday: () => void;
  focus: ViewSettings["focus"];
  onClearFocus: () => void;
  data: ChartData | undefined;
  view: ChartView | null;
}

/** What the focus is on, in words: a board's number, an observable's value, or a group's name. */
function focusLabel(focus: NonNullable<ViewSettings["focus"]>, data: ChartData, view: ChartView | null): string {
  if (focus.kind === "board") return `#${data.boards.find((b) => b.id === focus.id)?.number}`;
  if (focus.kind === "observable") return data.observables.find((o) => o.id === focus.id)?.value || "";
  return view?.groups.find((g) => g.id === focus.id)?.name || "the group";
}

/** The notes over the chart: a past date, a focus, and groups collapsed because the chart is crowded. */
export function ChartBanners({
  atDay,
  onBackToToday,
  focus,
  onClearFocus,
  data,
  view,
}: ChartBannersProps): ReactElement {
  const crowded = view?.autoCollapsed.length ?? 0;
  return (
    <div className="lc-banner">
      {atDay && (
        <div className="past">
          The chart as it stood at the end of {dayLabel(atDay)} (UTC). Suggestions and changes are off.
          <button type="button" onClick={onBackToToday}>
            Back to today
          </button>
        </div>
      )}
      {focus && view && (
        <div>
          Focused on {data ? focusLabel(focus, data, view) : ""} and what is within two steps of it ·{" "}
          {plural(view.focusHidden, "other item")} hidden
          <button type="button" onClick={onClearFocus}>
            Show everything
          </button>
        </div>
      )}
      {crowded > 0 && (
        <div>
          The chart is crowded, so the largest {crowded === 1 ? "group is" : "groups are"} collapsed. Focus on one item
          or pick an earlier date to see more.
        </div>
      )}
    </div>
  );
}
