import { useState, type ReactElement } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Shuffle } from "lucide-react";
import { useLabels } from "@shared/auth";
import { ATTRIBUTION_LABEL } from "@shared/format";
import { AutoTextarea } from "@shared/ui/AutoTextarea";
import { Button } from "@shared/ui/Button";
import { Field } from "@shared/ui/Field";
import { ActorBadge } from "@shared/ttp/ActorBadge";
import type { AttributionConfidence, TTPReport } from "@shared/types";
import { ActorSelect } from "../common/ActorSelect";
import { ReattributeDialog } from "../common/ReattributeDialog";
import { ik } from "../keys";
import type { ZoneFormState } from "./useZoneForm";
import type { ZoneRights } from "./zoneForm";

const CONFIDENCES = ["unknown", "suspected", "likely", "confirmed"] as const;

interface AttributionSectionProps {
  t: TTPReport;
  isLead: boolean;
  rights: ZoneRights;
  zone: ZoneFormState;
  /** Called after a re-attribution. */
  onMoved: () => void;
}

/** The final actor, confidence and rationale, and Re-attribute. */
export function AttributionSection({ t, isLead, rights, zone, onMoved }: AttributionSectionProps): ReactElement {
  const labels = useLabels();
  const qc = useQueryClient();
  const [reattr, setReattr] = useState(false);
  const { form, set } = zone;
  const editable = rights.canEditAttribution;
  return (
    <section className="col" style={{ gap: 10 }}>
      <div className="row">
        <div className="section-title grow">Attribution</div>
        {t.raw_status !== "withdrawn" && (
          <ReattributeButton managementHasIt={rights.managementHasIt} isLead={isLead} onClick={() => setReattr(true)} />
        )}
      </div>
      {rights.managementHasIt && (
        <div className="muted small">
          {labels.management} has this report: use Re-attribute to move it. A new version with the new actor goes to{" "}
          {labels.management} for a decision.
        </div>
      )}
      {t.attribution_by_role === "team" && t.threat_actor && (
        <div className="small muted row-wrap" style={{ gap: 6 }}>
          Team attribution: <ActorBadge actor={t.threat_actor} confidence={t.attribution_confidence} size="sm" />
        </div>
      )}
      {/* No empty choice (it used to save the default actor silently; pick "Unknown actor" instead),
          and team proposals are listed but not choosable until curated (as in Re-attribute). */}
      <Field
        label="Final actor"
        htmlFor="zone-actor"
        hint={editable ? "Catalog actors only: curate a team's proposal before attributing to it." : undefined}
      >
        <ActorSelect
          id="zone-actor"
          value={form.threat_actor_id}
          onChange={(v) => set("threat_actor_id", v)}
          disabled={!editable}
          allowEmpty={false}
          proposedDisabled
        />
      </Field>
      <Field label="Attribution confidence">
        <select
          className="select"
          value={form.attribution_confidence}
          onChange={(e) => set("attribution_confidence", e.target.value as AttributionConfidence)}
          disabled={!editable}
        >
          {CONFIDENCES.map((c) => (
            <option key={c} value={c}>
              {ATTRIBUTION_LABEL[c]}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Rationale" hint="Why this actor: shared infrastructure, tooling, timing, targeting.">
        <AutoTextarea
          value={form.attribution_rationale}
          onChange={(e) => set("attribution_rationale", e.target.value)}
          minRows={2}
          disabled={!editable}
        />
      </Field>
      {reattr && (
        <ReattributeDialog
          reports={[{ id: t.id, key: t.key, status: t.raw_status, threat_actor: t.threat_actor }]}
          onClose={() => setReattr(false)}
          onDone={() => {
            void qc.invalidateQueries({ queryKey: ik.ttp(t.id) });
            onMoved();
          }}
        />
      )}
    </section>
  );
}

interface ReattributeButtonProps {
  managementHasIt: boolean;
  isLead: boolean;
  onClick: () => void;
}

/** Once Management has the report, only the Intel lead re-attributes it. */
function ReattributeButton({ managementHasIt, isLead, onClick }: ReattributeButtonProps): ReactElement {
  const labels = useLabels();
  const leadOnly = managementHasIt && !isLead;
  return (
    <Button
      size="sm"
      icon={<Shuffle size={13} />}
      onClick={onClick}
      disabled={leadOnly}
      title={
        leadOnly
          ? `${labels.management} has this report: the ${labels.intel_cell} lead re-attributes it`
          : "Move this report to another threat actor"
      }
    >
      Re-attribute…
    </Button>
  );
}
