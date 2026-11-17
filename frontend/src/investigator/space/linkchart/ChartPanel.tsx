import type { ReactElement } from "react";
import type { ChartCtx } from "./chartCtx";
import type { ChartSelection } from "./chartTypes";
import { BoardPanel } from "./panel/BoardPanel";
import { GroupPanel } from "./panel/GroupPanel";
import { ObservablePanel } from "./panel/ObservablePanel";
import { Overview } from "./panel/Overview";
import { SuggestionPanel } from "./panel/SuggestionPanel";

/** The side panel's Overview/Details tab: the overview, or the details of what is selected. */
export function ChartPanel({ ctx, sel }: { ctx: ChartCtx; sel: ChartSelection | null }): ReactElement {
  if (!sel) return <Overview ctx={ctx} />;
  switch (sel.kind) {
    case "board":
      return <BoardPanel ctx={ctx} id={sel.id} />;
    case "observable":
      return <ObservablePanel ctx={ctx} id={sel.id} />;
    case "suggestion":
      return <SuggestionPanel ctx={ctx} id={sel.id} />;
    case "group": {
      const g = [...ctx.view.groups, ...ctx.view.trimmed.groups].find((x) => x.id === sel.id);
      return g ? <GroupPanel key={g.id} ctx={ctx} g={g} /> : <Overview ctx={ctx} />;
    }
  }
}
