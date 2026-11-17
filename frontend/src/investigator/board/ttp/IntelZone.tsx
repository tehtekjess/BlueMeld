// The Intel cell's zone of a TTP report: its assessment, final attribution and marking. Read-only
// for the team.
import type { ReactElement } from "react";
import { ActorBadge } from "@shared/ttp/ActorBadge";
import { Tlp } from "@shared/ui/Tlp";
import { ATTRIBUTION_LABEL } from "@shared/format";
import type { TTPReport } from "@shared/types";
import { useBoardCtx } from "../ctx";

export function IntelZone({ t }: { t: TTPReport }): ReactElement {
  const b = useBoardCtx();
  const byIntel = t.attribution_by_role === "intel";
  const cell = b.labels.intel_cell || "Intel cell";
  return (
    <section className="tf-sec intel-zone">
      <div className="tf-label">{cell} assessment</div>
      {t.intel_assessment ? (
        <p className="rtext">{t.intel_assessment}</p>
      ) : (
        <p className="muted small">
          {t.submitted_at
            ? "No written assessment yet."
            : `The ${cell} writes its assessment, final attribution, and marking here when it reviews the report.`}
        </p>
      )}
      {byIntel && (
        <div className="row wrap" style={{ gap: 6 }}>
          <span className="label">Final attribution</span>
          <ActorBadge actor={t.threat_actor} confidence={t.attribution_confidence} />
          <span className="muted small">{ATTRIBUTION_LABEL[t.attribution_confidence]}</span>
        </div>
      )}
      {byIntel && t.attribution_rationale && <div className="small">{t.attribution_rationale}</div>}
      {t.tlp && (
        <div className="row" style={{ gap: 6 }}>
          <span className="label">Marking</span> <Tlp tlp={t.tlp} />
        </div>
      )}
    </section>
  );
}
