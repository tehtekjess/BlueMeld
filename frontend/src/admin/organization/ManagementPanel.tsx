import type { ReactElement } from "react";
import { Toggle } from "../common/Toggle";
import { ChoiceList } from "@shared/ui/ChoiceList";
import { MANAGEMENT_VIEWS } from "./hints";
import type { OrgPanelProps } from "./orgDraft";

/** What Management is for here: a white cell judging what the teams reported, or an incident commander who reads
 * every board live. */
export function ManagementPanel({ org, draft: d, set }: OrgPanelProps): ReactElement {
  const management = org.labels.management || "Management";
  const boards = (org.labels.investigations || "investigations").toLowerCase();
  const intel = org.labels.intel_cell || "Intel cell";
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>{management}</h3>
      </div>
      <div className="panel-pad admin-form">
        <div className="field">
          <label>What {management} sees</label>
          <ChoiceList
            name="management_view"
            label={`What ${management} sees`}
            choices={org.options.management_views.map((v) => ({
              value: v,
              label: MANAGEMENT_VIEWS[v]?.label || v,
              hint: MANAGEMENT_VIEWS[v]?.hint(management, boards) ?? "",
            }))}
            value={d.management_view}
            onChange={(v) => set("management_view", v)}
          />
        </div>
        <Toggle
          checked={d.intel_lead_approves_urgent}
          onChange={(v) => set("intel_lead_approves_urgent", v)}
          label={`The ${intel} lead may approve urgent action requests`}
          hint={`On ${management}'s word, given outside BlueMeld: the lead approves an urgent request before endorsing it, and records whose instruction it was. Turn it off when ${management} must decide every request, as a white cell may.`}
        />
        <Toggle
          checked={d.allow_self_approval}
          onChange={(v) => set("allow_self_approval", v)}
          label="Let people decide on their own action requests"
          hint="Off, someone other than the person who raised a request endorses, returns, declines, approves or denies it. On, for a team too small for that, each such approval is audited."
        />
      </div>
    </section>
  );
}
