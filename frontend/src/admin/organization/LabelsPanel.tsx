import type { ReactElement } from "react";
import { Button } from "@shared/ui/Button";
import { DEFAULT_LABELS, EXERCISE_LABELS } from "@shared/labelSets";
import { LABEL_CONCEPTS } from "../data";
import type { OrgPanelProps } from "./orgDraft";

/** The organization's display labels, one per concept; blank uses the default. */
export function LabelsPanel({ draft: d, set }: Omit<OrgPanelProps, "org">): ReactElement {
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Display labels</h3>
      </div>
      <div className="panel-pad admin-form">
        <p className="small muted">
          The UI reads these everywhere; the API keeps the neutral names. Leave a field blank to use the default.
        </p>
        <div className="label-table">
          {LABEL_CONCEPTS.map(({ key, hint }) => (
            <div key={key} style={{ display: "contents" }}>
              <div>
                <div className="concept">{key}</div>
                <div className="tiny faint">{hint}</div>
              </div>
              <input
                className="input"
                aria-label={`Display label for ${key}`}
                placeholder={DEFAULT_LABELS[key]}
                value={d.labels[key] ?? ""}
                onChange={(e) => set("labels", { ...d.labels, [key]: e.target.value })}
              />
            </div>
          ))}
        </div>
        <div className="row-wrap">
          <Button size="sm" onClick={() => set("labels", { ...d.labels, ...EXERCISE_LABELS })}>
            Exercise labels
          </Button>
          <Button size="sm" onClick={() => set("labels", Object.fromEntries(LABEL_CONCEPTS.map((c) => [c.key, ""])))}>
            Reset to defaults
          </Button>
        </div>
      </div>
    </section>
  );
}
