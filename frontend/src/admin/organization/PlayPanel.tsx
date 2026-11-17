import type { ReactElement } from "react";
import { Field } from "@shared/ui/Field";
import { Toggle } from "../common/Toggle";
import type { OrgPanelProps } from "./orgDraft";

/** Replay clustering and whether restricted replays may be exported as standalone files. */
export function PlayPanel({ draft: d, set }: Omit<OrgPanelProps, "org">): ReactElement {
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Play mode and exports</h3>
      </div>
      <div className="panel-pad admin-form">
        <Field
          label="Replay cluster window (seconds)"
          hint="Blank uses the default: off below 60 events, 300 s at 60 or more. Clustering is forced above 500 events."
        >
          <input
            className="input"
            inputMode="numeric"
            placeholder="default"
            value={d.cluster_window}
            onChange={(e) => set("cluster_window", e.target.value)}
            style={{ maxWidth: 200 }}
          />
        </Field>
        <Toggle
          checked={d.allow_restricted_html_export}
          onChange={(v) => set("allow_restricted_html_export", v)}
          label="Allow standalone HTML replays for TLP:AMBER+STRICT and TLP:RED"
          hint="Standalone replays are self-contained files that can be forwarded. Off by default for restricted markings."
        />
      </div>
    </section>
  );
}
