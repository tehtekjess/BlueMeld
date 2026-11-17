import type { ReactElement } from "react";
import { Save } from "lucide-react";
import { useLabels } from "@shared/auth";
import { AutoTextarea } from "@shared/ui/AutoTextarea";
import { Button } from "@shared/ui/Button";
import { Field } from "@shared/ui/Field";
import { TlpSelect } from "../common/TlpSelect";
import type { ZoneFormState } from "./useZoneForm";
import type { ZoneRights } from "./zoneForm";

interface AssessmentSectionProps {
  rights: ZoneRights;
  zone: ZoneFormState;
}

/** The Intel assessment, the TLP and the text for Management, with the zone's Save. */
export function AssessmentSection({ rights, zone }: AssessmentSectionProps): ReactElement {
  const labels = useLabels();
  const { form, set } = zone;
  return (
    <section className="col" style={{ gap: 10 }}>
      <div className="section-title">Assessment and marking</div>
      <Field label={`${labels.intel_cell} assessment`} hint="Shown to the team and, once forwarded, to management.">
        <AutoTextarea
          value={form.intel_assessment}
          onChange={(e) => set("intel_assessment", e.target.value)}
          minRows={3}
          disabled={!rights.canEdit}
        />
      </Field>
      <Field label="TLP">
        <TlpSelect value={form.tlp} onChange={(v) => set("tlp", v)} disabled={!rights.canEdit} />
      </Field>
      <Field
        label={`Text for ${labels.management}`}
        hint={
          rights.canFinalize
            ? "Plain language, no indicator values. You finalize it; the version check needs it."
            : `Drafted by the team; the ${labels.intel_cell} lead finalizes it.`
        }
      >
        <AutoTextarea
          value={form.management_text}
          onChange={(e) => set("management_text", e.target.value)}
          minRows={3}
          disabled={!rights.canFinalize}
        />
      </Field>
      {rights.canEdit && <SaveRow zone={zone} />}
    </section>
  );
}

function SaveRow({ zone }: { zone: ZoneFormState }): ReactElement {
  const n = zone.dirtyKeys.length;
  return (
    <div className="row">
      {n > 0 && (
        <span className="muted small">
          {n} unsaved change{n > 1 ? "s" : ""}
        </span>
      )}
      <span className="spacer" />
      {n > 0 && (
        <Button size="sm" variant="ghost" onClick={zone.discard}>
          Discard
        </Button>
      )}
      <Button size="sm" variant="primary" icon={<Save size={13} />} busy={zone.busy} disabled={!n} onClick={zone.save}>
        Save
      </Button>
    </div>
  );
}
