import type { ReactElement } from "react";
import { TACTIC_LABEL } from "@shared/format";
import type { Campaign } from "@shared/types";
import { Button } from "@shared/ui/Button";
import { cx } from "@shared/ui/cx";
import type { ChartCtx } from "../chartCtx";
import type { VGroup } from "../model";

const TACTIC_ORDER = Object.keys(TACTIC_LABEL);

/** The ATT&CK techniques the campaign's boards reported, in kill-chain order, with a link to the ATT&CK view. */
export function CampaignTechniques({ ctx, g, c }: { ctx: ChartCtx; g: VGroup; c: Campaign }): ReactElement {
  const ttps = g.data.board_ids.flatMap((id) => ctx.boards.get(id)?.ttps ?? []).filter((t) => t.attack_id);
  ttps.sort((a, b) => TACTIC_ORDER.indexOf(a.tactic || "") - TACTIC_ORDER.indexOf(b.tactic || ""));
  return (
    <div className="lc-sec">
      <h3>
        Techniques seen
        <span className="spacer" />
        <Button size="sm" variant="ghost" onClick={() => ctx.openAttack(c.id)}>
          Open in ATT&amp;CK →
        </Button>
      </h3>
      {ttps.length ? (
        <div className="lc-tactics">
          {ttps.map((t) => (
            <span
              key={t.id}
              className={cx("lc-tac", t.status === "accepted" && "accepted", t.status === "draft" && "draft")}
              title={`${t.key} · ${t.status}`}
            >
              <b>{TACTIC_LABEL[t.tactic || ""] || "No tactic"}</b>
              {t.attack_id} {t.technique}
            </span>
          ))}
        </div>
      ) : (
        <div className="small muted">No TTP reports yet.</div>
      )}
      <div className="tiny muted">
        The ATT&amp;CK view, filtered to this campaign, shows which stages have no evidence yet.
      </div>
    </div>
  );
}
