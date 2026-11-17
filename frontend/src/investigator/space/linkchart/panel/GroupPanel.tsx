import type { ReactElement } from "react";
import type { ChartCtx } from "../chartCtx";
import type { VGroup } from "../model";
import { CampaignPanel } from "./CampaignPanel";
import { UnnamedGroupPanel } from "./UnnamedGroupPanel";

/** A group's details: a named campaign, or an unnamed group with a form to name it. */
export function GroupPanel({ ctx, g }: { ctx: ChartCtx; g: VGroup }): ReactElement {
  const c = g.campaign;
  return c ? <CampaignPanel ctx={ctx} g={g} c={c} /> : <UnnamedGroupPanel ctx={ctx} g={g} />;
}
