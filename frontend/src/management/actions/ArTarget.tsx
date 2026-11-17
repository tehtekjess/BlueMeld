import type { ReactElement } from "react";
import type { ActionRequest } from "@shared/types";

const BAND_LABEL: Readonly<Record<string, string>> = {
  blue: "our system",
  grey: "outside system",
  red: "attacker system",
};

/** The name of what an action is aimed at, for dialog titles. */
export const targetName = (a: ActionRequest): string => a.target_system?.label || a.target;

/** What the action is aimed at: a system on the map (with its identifiers) or a plain value. */
export function ArTarget({ a }: { a: ActionRequest }): ReactElement {
  const s = a.target_system;
  if (!s) return <div className="mg-ar-target mono">{a.target}</div>;
  const typedOther = !!a.target && a.target !== s.label;
  return (
    <div className="mg-ar-target-sys">
      <div className="row-wrap">
        <span className={`node-pill band-${s.band} mg-ar-sys`} title={BAND_LABEL[s.band]}>
          {s.label}
        </span>
        <span className="muted small">
          {BAND_LABEL[s.band] || s.band}
          {s.role ? ` · ${s.role}` : ""}
        </span>
      </div>
      {(s.identifiers.length > 0 || typedOther) && (
        <div className="mono small muted mg-ar-ids">
          {[...(typedOther && !s.identifiers.includes(a.target) ? [a.target] : []), ...s.identifiers].join(" · ")}
        </div>
      )}
    </div>
  );
}
