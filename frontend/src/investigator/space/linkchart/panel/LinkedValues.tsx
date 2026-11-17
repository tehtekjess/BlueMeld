// A selected value's links to other values on the mind map's panel ("resolves to 203.0.113.44"),
// with Link to another value and a remove button. "As of" a past day, the links drawn then, read-only.

import { useState, type ReactElement } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link2 } from "lucide-react";
import { api } from "@shared/api";
import { LinkValueDialog } from "@shared/observables/LinkValueDialog";
import { RelationList } from "@shared/observables/RelationList";
import { toast } from "@shared/toast";
import type { ChartObservable, ObservableDetail } from "@shared/types";
import { Button } from "@shared/ui/Button";
import { QueryView } from "@shared/ui/QueryView";
import { useSubmit } from "@shared/ui/useSubmit";
import { qk } from "../../../data";
import type { ChartCtx } from "../chartCtx";

export function LinkedValues({ ctx, o }: { ctx: ChartCtx; o: ChartObservable }): ReactElement {
  return (
    <div className="lc-sec">
      <h3>Linked values</h3>
      {ctx.readOnly ? <DrawnThen ctx={ctx} id={o.id} /> : <LiveLinks ctx={ctx} o={o} />}
    </div>
  );
}

/** The links the chart drew at its date, read from this value as the live list reads them. */
function DrawnThen({ ctx, id }: { ctx: ChartCtx; id: string }): ReactElement {
  const rels = ctx.data.relations.filter((r) => r.from === id || r.to === id);
  if (!rels.length) return <div className="small muted">None on the chart at this date.</div>;
  return (
    <ul className="rel-list">
      {rels.map((r) => {
        const other = <span className="mono">{ctx.obs.get(r.from === id ? r.to : r.from)?.value}</span>;
        return (
          <li key={`${r.from}${r.to}${r.verb}`}>
            {r.from === id ? (
              <>
                <span className="muted">{r.label} </span>
                {other}
              </>
            ) : (
              <>
                {other}
                <span className="muted"> {r.label} it</span>
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Whether going to `id` lands on the chart in this view: drawn, or folded into a collapsed group (which opens). */
function onChart(ctx: ChartCtx, id: string): boolean {
  return ctx.view.nodes.some((n) => n.id === id) || ctx.view.groups.some((g) => g.collapsed && g.members.includes(id));
}

/** Today's links (also to values not on the chart), each removable, and Link to another value. */
function LiveLinks({ ctx, o }: { ctx: ChartCtx; o: ChartObservable }): ReactElement {
  const [linking, setLinking] = useState(false);
  const detail = useQuery({
    queryKey: qk.chartObservable(ctx.wsId, o.id),
    queryFn: () => api.get<ObservableDetail>(`/observables/${o.id}`),
  });
  const remove = useSubmit(async (id: number) => {
    await api.del(`/observable-relations/${id}`);
    toast("Removed the link");
    await ctx.refresh();
  });
  return (
    <>
      <QueryView query={detail} errorTitle="Could not load its links" loadingLabel="Loading its links…">
        {(d) =>
          d.relations.length ? (
            <RelationList
              value={o.value}
              relations={d.relations}
              busy={remove.busy}
              onRemove={(r) => void remove.submit(r.id)}
              onPick={(r) => ctx.select({ kind: "observable", id: r.other.id })}
              canPick={(r) => onChart(ctx, r.other.id)}
            />
          ) : (
            <div className="small muted">
              Not linked to another value. A domain and the address it resolves to, say, connect the boards that saw
              them.
            </div>
          )
        }
      </QueryView>
      <div className="row" style={{ gap: 6 }}>
        <Button size="sm" icon={<Link2 size={13} />} onClick={() => setLinking(true)}>
          Link to another value
        </Button>
      </div>
      {linking && (
        <LinkValueDialog
          wsId={ctx.wsId}
          from={o}
          onClose={() => setLinking(false)}
          onLinked={async (sentence) => {
            toast(`Linked: ${sentence}`);
            await ctx.refresh();
          }}
        />
      )}
    </>
  );
}
