import { useState, type ReactElement } from "react";
import { useLabels } from "@shared/auth";
import { fmtTime } from "@shared/format";
import type { Campaign } from "@shared/types";
import { Confirm } from "@shared/ui/Confirm";
import { Seg } from "@shared/ui/Seg";
import { useLatestChoice } from "@shared/ui/useLatestSave";
import { useThreatActors } from "../../../data";
import type { ChartCtx } from "../chartCtx";
import type { VGroup } from "../model";
import { BackToOverview } from "./BackToOverview";
import { BoardList } from "./BoardList";
import { campaignPatcher, forgetCampaign, type PatchCampaign } from "./campaignApi";
import { CampaignSummary } from "./CampaignSummary";
import { CampaignTechniques } from "./CampaignTechniques";
import { CampaignTheory } from "./CampaignTheory";
import { Pair } from "./Pair";
import { CONFIDENCE_OPTIONS, linkedBy } from "./panelText";
import { QuestionsHere } from "./QuestionsHere";

/** A named candidate campaign: its actor, confidence, theory, activity, techniques, boards and questions. */
export function CampaignPanel({ ctx, g, c }: { ctx: ChartCtx; g: VGroup; c: Campaign }): ReactElement {
  const actors = useThreatActors();
  const patch = campaignPatcher(ctx, c.id);
  return (
    <>
      <BackToOverview onBack={() => ctx.select(null)} />
      <CampaignSummary ctx={ctx} g={g} c={c} actors={actors} patch={patch} />
      <CampaignAuthors c={c} />
      <CampaignConfidence readOnly={ctx.readOnly} c={c} patch={patch} />
      <CampaignTheory key={c.id} ctx={ctx} g={g} c={c} patch={patch} />
      <CampaignActivity ctx={ctx} g={g} />
      <CampaignTechniques ctx={ctx} g={g} c={c} />
      <BoardList ctx={ctx} g={g} />
      <QuestionsHere ctx={ctx} anchor={`campaign:${c.id}`} />
      <ForgetCampaign ctx={ctx} c={c} />
    </>
  );
}

/** Who named the campaign and wrote its theory, when the Intel cell did: it writes on a team's mind map too
 * (SPEC 4.8). Nothing for the team's own. */
function CampaignAuthors({ c }: { c: Campaign }): ReactElement | null {
  const labels = useLabels();
  const cell = labels.intel_cell || "Intel cell";
  const parts = [
    c.created_by.cell === "intel" ? `Named by ${c.created_by.name ?? "someone"} (${cell})` : "",
    c.theory_by?.cell === "intel" ? `Theory by ${c.theory_by.name ?? "someone"} (${cell})` : "",
  ].filter(Boolean);
  if (!parts.length) return null;
  return <div className="lc-sec small muted">{parts.join(" · ")}</div>;
}

/** The confidence switch: quick changes are saved one at a time, the last one winning. */
function ConfidenceSwitch({ c, patch }: { c: Campaign; patch: PatchCampaign }): ReactElement {
  const confidence = useLatestChoice(c.confidence, (v) => patch({ confidence: v }));
  return (
    <Seg<Campaign["confidence"]> value={confidence.value} onChange={confidence.choose} options={CONFIDENCE_OPTIONS} />
  );
}

function CampaignConfidence({
  readOnly,
  c,
  patch,
}: {
  readOnly: boolean;
  c: Campaign;
  patch: PatchCampaign;
}): ReactElement {
  return (
    <div className="lc-sec">
      <h3>Confidence</h3>
      {readOnly ? <span className="badge">{c.confidence}</span> : <ConfidenceSwitch c={c} patch={patch} />}
    </div>
  );
}

function CampaignActivity({ ctx, g }: { ctx: ChartCtx; g: VGroup }): ReactElement {
  const first = g.data.board_ids
    .map((id) => ctx.boards.get(id)?.opened_at)
    .filter((t): t is string => !!t)
    .sort()[0];
  return (
    <div className="lc-sec">
      <h3>Activity</h3>
      <dl className="lc-kv">
        <Pair term="First board">{first ? fmtTime(first, { date: true }) : "—"}</Pair>
        <Pair term="Boards">{g.data.board_ids.length}</Pair>
        <Pair term="Linked by">{linkedBy(ctx, g)}</Pair>
      </dl>
    </div>
  );
}

/** "Forget this name…" and its confirmation: the boards stay connected as an unnamed group. */
function ForgetCampaign({ ctx, c }: { ctx: ChartCtx; c: Campaign }): ReactElement {
  const labels = useLabels();
  const [forget, setForget] = useState(false);
  return (
    <>
      {!ctx.readOnly && (
        <div>
          <button type="button" className="lc-back" style={{ color: "var(--muted)" }} onClick={() => setForget(true)}>
            Forget this name…
          </button>
        </div>
      )}
      {forget && (
        <Confirm
          title={`Forget "${c.name}"?`}
          body={`The boards stay connected on the chart as an unnamed group. The theory and the campaign's questions are removed. ${labels.intel_cell || "The Intel cell"} is not affected.`}
          confirmLabel="Forget it"
          danger
          onConfirm={() => forgetCampaign(ctx, c.id)}
          onClose={() => setForget(false)}
        />
      )}
    </>
  );
}
