import type { ReactElement } from "react";
import { ShieldAlert } from "lucide-react";
import { Field } from "@shared/ui/Field";
import { ChoiceList } from "@shared/ui/ChoiceList";
import { IOC_MODES, NETWORK_MODELS } from "./hints";
import { toDraft, type OrgPanelProps } from "./orgDraft";

/** Who decides what is an IOC, and whether the teams share one network. */
export function IndicatorsPanel({ org, draft: d, set }: OrgPanelProps): ReactElement {
  const intel = org.labels.intel_cell || "Intel cell";
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Indicators and the network</h3>
      </div>
      <div className="panel-pad admin-form">
        <div className="field">
          <label>Who decides what is an IOC</label>
          <ChoiceList
            name="ioc_mode"
            label="IOC mode"
            choices={org.options.ioc_modes.map((m) => ({
              value: m,
              label: IOC_MODES[m]?.label || m,
              hint: IOC_MODES[m]?.hint(intel) ?? "",
            }))}
            value={d.ioc_mode}
            onChange={(m) => set("ioc_mode", m)}
          />
        </div>
        <div className="field">
          <label>How the teams' networks relate</label>
          <ChoiceList
            name="network_model"
            label="Network model"
            choices={org.options.network_models.map((m) => ({
              value: m,
              label: NETWORK_MODELS[m]?.label || m,
              hint: NETWORK_MODELS[m]?.hint ?? "",
            }))}
            value={d.network_model}
            onChange={(m) => set("network_model", m)}
          />
          {d.network_model !== toDraft(org).network_model && (
            <div className="callout callout-warn small">
              <ShieldAlert size={16} style={{ flex: "0 0 auto" }} />
              <span>
                This changes what existing links to the common operating picture mean. It is best set before teams start
                linking systems.
              </span>
            </div>
          )}
        </div>
        <Field
          label="Internal DNS domains"
          hint={`Names under these are your machines (fs-01.corp.example.com is FS-01), not public domains. Separate them with commas; up to ${org.internal_domains_max}.`}
        >
          <input
            className="input mono"
            value={d.internal_domains}
            placeholder="corp.example.com, halcyon.test"
            onChange={(e) => set("internal_domains", e.target.value)}
          />
        </Field>
      </div>
    </section>
  );
}
