import type { ReactElement } from "react";
import { plural } from "@shared/format";
import { TeamBadge } from "@shared/teams";
import type { ActorSummary } from "@shared/types";

/** "Where": the teams the actor was reported by, and their systems it touched. */
export function Where({ s }: { s: ActorSummary }): ReactElement | null {
  if (!s.workspaces.length) return null;
  return (
    <div className="panel">
      <div className="panel-head">
        <h3>Where</h3>
      </div>
      <div className="panel-pad col" style={{ gap: 10 }}>
        {s.workspaces.map((w) => {
          const systems = s.systems.filter((x) => x.workspace_id === w.id);
          return (
            <div key={w.id}>
              <div className="row-wrap">
                <TeamBadge workspaceId={w.id} name={w.name} />
                <span className="muted small">{plural(w.reports, "report")}</span>
              </div>
              {systems.length > 0 && (
                <div className="row-wrap" style={{ marginTop: 4 }}>
                  {systems.map((x) => (
                    <span key={x.label} className="node-pill band-blue">
                      {x.label}
                    </span>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
