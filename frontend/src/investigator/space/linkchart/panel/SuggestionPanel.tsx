import type { ReactElement } from "react";
import type { ChartCtx } from "../chartCtx";
import { BackToOverview } from "./BackToOverview";
import { SuggestionCard } from "./SuggestionCard";

/** A suggested link picked on the chart, or a note that someone already decided on it. */
export function SuggestionPanel({ ctx, id }: { ctx: ChartCtx; id: string }): ReactElement {
  const s = ctx.data.suggestions.find((x) => x.id === id);
  return (
    <>
      <BackToOverview onBack={() => ctx.select(null)} />
      {s ? <SuggestionCard ctx={ctx} s={s} /> : <div className="small muted">Already decided.</div>}
    </>
  );
}
