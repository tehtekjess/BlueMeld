import type { ReactElement } from "react";
import { useLabels } from "@shared/auth";
import type { Labels } from "@shared/types";

const EVENT_GROUP_LABEL: Record<string, string> = {
  investigation: "Investigations",
  ttp_report: "TTP reports",
  version: "Versions (reports forwarded to Management)",
  bulletin: "Bulletins",
  actor_brief: "Threat actor briefs",
  cop: "Common operating picture",
  action_request: "Action requests",
  assistance_request: "Assistance requests",
};

interface EventPickerProps {
  /** Every webhook event type, "group.event" (e.g. "bulletin.published"). */
  options: readonly string[];
  selected: ReadonlySet<string>;
  onToggle: (event: string, on: boolean) => void;
}

/** Checkboxes for the webhook event types, grouped by what they are about. */
export function EventPicker({ options, selected, onToggle }: EventPickerProps): ReactElement {
  const labels = useLabels();
  return (
    <div className="col" style={{ paddingLeft: 22, gap: 8 }}>
      {[...groupEvents(options)].map(([g, evs]) => (
        <div key={g}>
          <div className="section-title" style={{ marginBottom: 4 }}>
            {groupLabel(g, labels)}
          </div>
          <div className="check-grid">
            {evs.map((e) => (
              <label key={e} className="mono small">
                <input type="checkbox" checked={selected.has(e)} onChange={(ev) => onToggle(e, ev.target.checked)} />
                {e.split(".").slice(1).join(".").replace(/_/g, " ")}
              </label>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Event types by their group (the part before the first "."), in the order they first appear. */
function groupEvents(options: readonly string[]): Map<string, string[]> {
  const groups = new Map<string, string[]>();
  for (const e of options) {
    const g = e.split(".")[0] ?? e;
    const events = groups.get(g);
    if (events) events.push(e);
    else groups.set(g, [e]);
  }
  return groups;
}

/** A group's heading, with the organization's names for Management, investigations and bulletins. */
function groupLabel(group: string, labels: Labels): string {
  if (group === "version") return `Versions (reports forwarded to ${labels.management || "Management"})`;
  if (group === "investigation") return labels.investigations || "Investigations";
  if (group === "bulletin") return labels.bulletins || "Bulletins";
  return EVENT_GROUP_LABEL[group] || group.replace(/_/g, " ");
}
