import type { ReactElement } from "react";
import { Lock } from "lucide-react";
import { useLabels } from "@shared/auth";
import type { TTPReport, VersionDraft } from "@shared/types";
import { externalStage } from "./forwarding";

interface VersionNoticesProps {
  t: TTPReport;
  d: VersionDraft;
  ro: boolean;
  canForward: boolean;
}

/** Why the page is read-only, why the report cannot be forwarded, or that the next stage is external. */
export function VersionNotices({ t, d, ro, canForward }: VersionNoticesProps): ReactElement {
  const labels = useLabels();
  const external = externalStage(d);
  return (
    <>
      {ro && (
        <div className="callout callout-info small" style={{ marginBottom: 14 }}>
          <Lock size={14} /> Read-only: only the {labels.intel_cell} lead prepares versions and forwards to{" "}
          {labels.management}. You can still vet the IOC candidates listed here.
        </div>
      )}
      {!canForward && (
        <div className="callout small" style={{ marginBottom: 14 }}>
          The report is {t.status_label.label.toLowerCase()}; it can be forwarded only while it is with the{" "}
          {labels.intel_cell}.
        </div>
      )}
      {external && (
        <div className="callout callout-info small" style={{ marginBottom: 14 }}>
          The next stage is {external.label}. Forwarding sends the report there and creates no version; the version for{" "}
          {labels.management} is made from this draft when the report reaches {labels.management}.
        </div>
      )}
    </>
  );
}
