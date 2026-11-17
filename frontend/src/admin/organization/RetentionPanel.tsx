import type { ReactElement } from "react";
import { ShieldAlert } from "lucide-react";
import { useLabels } from "@shared/auth";
import { Field } from "@shared/ui/Field";
import { Toggle } from "../common/Toggle";
import type { OrgPanelProps } from "./orgDraft";

/** How long closed investigations are kept, and the legal hold that suspends deletion. */
export function RetentionPanel({ draft: d, set }: Omit<OrgPanelProps, "org">): ReactElement {
  const investigations = (useLabels().investigations || "investigations").toLowerCase();
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Retention and legal hold</h3>
      </div>
      <div className="panel-pad admin-form">
        <Field
          label="Retention (days)"
          hint={`Closed ${investigations} older than this are removed by the worker, with their evidence. Blank keeps everything.`}
        >
          <input
            className="input"
            inputMode="numeric"
            placeholder="keep forever"
            value={d.retention_days}
            onChange={(e) => set("retention_days", e.target.value)}
            style={{ maxWidth: 200 }}
          />
        </Field>
        <Toggle
          checked={d.legal_hold}
          onChange={(v) => set("legal_hold", v)}
          label="Legal hold"
          hint="Suspends retention and blocks evidence tombstoning across the organization."
        />
        {d.retention_days.trim() && !d.legal_hold && (
          <div className="callout callout-warn small">
            <ShieldAlert size={16} style={{ flex: "0 0 auto" }} />
            <span>
              Retention permanently deletes closed {investigations} and their evidence after {d.retention_days} days.
              Export the organization first if you need an archive.
            </span>
          </div>
        )}
        {d.legal_hold && (
          <div className="callout callout-info small">
            <ShieldAlert size={16} style={{ flex: "0 0 auto" }} />
            <span>
              Legal hold is on: nothing is deleted by retention and no evidence can be tombstoned until it is lifted.
            </span>
          </div>
        )}
      </div>
    </section>
  );
}
