import type { ReactElement } from "react";
import type { ActionRequest } from "@shared/types";

const BAND_LABEL: Record<string, string> = { blue: "our system", grey: "outside system", red: "attacker system" };

/** The task's target: a system from the team's map with the identifiers to act on, or the
 * value the team typed when no system was chosen. */
export function TaskTarget({ t }: { t: ActionRequest }): ReactElement {
  const s = t.target_system;
  if (!s) return <div className="gd-task-target mono">{t.target}</div>;
  const ids = [...new Set([...(t.target && t.target !== s.label ? [t.target] : []), ...s.identifiers])];
  return (
    <div className="gd-target">
      <div className="row-wrap">
        <span className={`node-pill band-${s.band} gd-target-sys`}>{s.label}</span>
        <span className="muted small">
          {BAND_LABEL[s.band] || s.band}
          {s.role ? ` · ${s.role}` : ""}
        </span>
      </div>
      {ids.length > 0 && (
        <div className="gd-ids" aria-label="Identifiers">
          {ids.map((v) => (
            <span key={v} className="gd-id mono" title="Identifier">
              {v}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
