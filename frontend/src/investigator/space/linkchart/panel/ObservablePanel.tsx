import type { ReactElement } from "react";
import { Crosshair } from "lucide-react";
import { Button } from "@shared/ui/Button";
import { cx } from "@shared/ui/cx";
import type { ChartCtx } from "../chartCtx";
import { BackToOverview } from "./BackToOverview";
import { LinkedValues } from "./LinkedValues";
import { NotHere } from "./NotHere";
import { Pair } from "./Pair";
import { iocBadge, iocLabel } from "./panelText";
import { QuestionsHere } from "./QuestionsHere";
import { SuggestionCard } from "./SuggestionCard";

/** An observable's details: its IOC state, the boards that saw it, its links to other values, and questions. */
export function ObservablePanel({ ctx, id }: { ctx: ChartCtx; id: string }): ReactElement {
  const o = ctx.obs.get(id);
  if (!o) return <NotHere onBack={() => ctx.select(null)} />;
  const edges = ctx.data.edges.filter((e) => e.observable === id);
  const sugg = ctx.data.suggestions.filter((s) => s.observable_id === id);
  return (
    <>
      <BackToOverview onBack={() => ctx.select(null)} />
      <div className="lc-sec">
        <div className="row-wrap" style={{ gap: 6 }}>
          <span className="badge">{o.type}</span>
          <span className={cx("badge", iocBadge(o.ioc))}>{iocLabel(o.ioc)}</span>
        </div>
        <h2 className="mono">{o.value}</h2>
        <div className="row" style={{ gap: 6 }}>
          <Button size="sm" icon={<Crosshair size={13} />} onClick={() => ctx.focus({ kind: "observable", id })}>
            Focus
          </Button>
        </div>
      </div>
      <div className="lc-sec">
        <h3>Seen on</h3>
        <dl className="lc-kv">
          {edges.map((e) => (
            <Pair key={e.board} term={e.role}>
              <button type="button" className="lc-chip" onClick={() => ctx.select({ kind: "board", id: e.board })}>
                #{ctx.boards.get(e.board)?.number} {ctx.boards.get(e.board)?.title}
              </button>
            </Pair>
          ))}
        </dl>
        {sugg.map((s) => (
          <SuggestionCard key={s.id} ctx={ctx} s={s} />
        ))}
      </div>
      <LinkedValues ctx={ctx} o={o} />
      <QuestionsHere ctx={ctx} anchor={`observable:${id}`} />
    </>
  );
}
