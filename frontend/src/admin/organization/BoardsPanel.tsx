import type { ReactElement } from "react";
import { Toggle } from "../common/Toggle";
import type { OrgPanelProps } from "./orgDraft";

/** What every team's investigation boards show: the what's-next strip. */
export function BoardsPanel({ draft: d, set }: Omit<OrgPanelProps, "org">): ReactElement {
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Investigation boards</h3>
      </div>
      <div className="panel-pad admin-form">
        <Toggle
          checked={d.next_steps_strip}
          onChange={(v) => set("next_steps_strip", v)}
          label="Show the what's-next strip"
          hint="Under each board's header, for the team: the steps of a hunt (collect, tag, timeline, report, submit), which are done, and one button for the next. Each person can still collapse it."
        />
      </div>
    </section>
  );
}
