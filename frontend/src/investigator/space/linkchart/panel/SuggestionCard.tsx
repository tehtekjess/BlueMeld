import type { ReactElement } from "react";
import { api } from "@shared/api";
import { toast } from "@shared/toast";
import type { ChartSuggestion } from "@shared/types";
import { Button } from "@shared/ui/Button";
import { useExclusiveSubmit } from "@shared/ui/useSubmit";
import type { ChartCtx } from "../chartCtx";

/** A suggested link from a board to an observable it mentions, with Tag it and Dismiss. */
export function SuggestionCard({ ctx, s }: { ctx: ChartCtx; s: ChartSuggestion }): ReactElement {
  const b = ctx.boards.get(s.investigation_id);
  const o = ctx.obs.get(s.observable_id);
  // one answer at a time, busy until the chart has reloaded without the suggestion: a second click
  // would tag or dismiss it again
  const { running, run } = useExclusiveSubmit<"accept" | "dismiss">();
  const act = (what: "accept" | "dismiss"): Promise<void> =>
    run(what, async () => {
      await api.post(`/workspaces/${ctx.wsId}/chart/suggestions/${what}`, {
        investigation_id: s.investigation_id,
        observable_id: s.observable_id,
      });
      toast(what === "accept" ? `Tagged ${o?.value} on #${b?.number}` : "Dismissed; it won't be suggested again");
      await ctx.refresh();
    });
  return (
    <div className="lc-item">
      <span className="mark" />
      <div className="grow col" style={{ gap: 4 }}>
        <div>
          <b>Suggested:</b> link #{b?.number} to <span className="mono">{o?.value}</span>
        </div>
        <div className="tiny muted">{s.reason}</div>
        {!ctx.readOnly && (
          <div className="row" style={{ gap: 6 }}>
            <Button
              size="sm"
              variant="primary"
              busy={running === "accept"}
              disabled={running !== null}
              onClick={() => void act("accept")}
            >
              Tag it and link
            </Button>
            <Button
              size="sm"
              busy={running === "dismiss"}
              disabled={running !== null}
              onClick={() => void act("dismiss")}
            >
              Dismiss
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
