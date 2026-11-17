import type { ReactElement } from "react";
import { Crosshair, Maximize2, Minimize2 } from "lucide-react";
import { plural } from "@shared/format";
import { Button } from "@shared/ui/Button";
import { useThreatActors } from "../../../data";
import type { ChartCtx } from "../chartCtx";
import type { VGroup } from "../model";
import { BackToOverview } from "./BackToOverview";
import { BoardList } from "./BoardList";
import { NameCampaignForm } from "./NameCampaignForm";
import { linkedBy } from "./panelText";
import { useNameCampaign } from "./useNameCampaign";

/** Boards connected by shared observables or links that nobody has named as a campaign yet. */
export function UnnamedGroupPanel({ ctx, g }: { ctx: ChartCtx; g: VGroup }): ReactElement {
  const actors = useThreatActors();
  const draft = useNameCampaign(ctx, g);
  return (
    <>
      <BackToOverview onBack={() => ctx.select(null)} />
      <div className="lc-sec">
        <h2>Unnamed group</h2>
        <div className="small muted">
          {plural(g.data.board_ids.length, "board")} are connected through {linkedBy(ctx, g)}. Name the group to track
          it as a candidate campaign and write down what you think is happening.
        </div>
        <div className="row" style={{ gap: 6 }}>
          <Button size="sm" icon={<Crosshair size={13} />} onClick={() => ctx.focus({ kind: "group", id: g.id })}>
            Focus
          </Button>
          <Button
            size="sm"
            icon={g.collapsed ? <Maximize2 size={13} /> : <Minimize2 size={13} />}
            onClick={() => ctx.setCollapsed(g.id, !g.collapsed)}
          >
            {g.collapsed ? "Expand" : "Collapse"}
          </Button>
        </div>
      </div>
      {!ctx.readOnly && <NameCampaignForm draft={draft} actors={actors} />}
      <BoardList ctx={ctx} g={g} />
    </>
  );
}
