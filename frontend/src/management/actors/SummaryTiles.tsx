import type { ReactElement, ReactNode } from "react";
import { useLabels } from "@shared/auth";
import { ago, fmtUtc, plural } from "@shared/format";
import type { ActorSummary } from "@shared/types";

interface SummaryTilesProps {
  s: ActorSummary;
  /** A fourth, highlighted tile (the reports awaiting a decision). */
  extra?: { label: string; value: ReactNode };
}

/** An actor's footprint as stat tiles: accepted reports, own systems affected, when it was active. */
export function SummaryTiles({ s, extra }: SummaryTilesProps): ReactElement {
  const labels = useLabels();
  return (
    <div className="grid-stats mg-stats">
      <div className="panel stat">
        <div className="row muted">Accepted reports</div>
        <div className="n">{s.reports}</div>
        <div className="l">{plural(s.techniques.length, "technique")}</div>
      </div>
      <div className="panel stat">
        <div className="row muted">Own systems affected</div>
        <div className="n">{s.blue_systems}</div>
        <div className="l">
          across{" "}
          {plural(
            s.workspaces.length,
            (labels.workspace || "team").toLowerCase(),
            (labels.workspaces || "teams").toLowerCase(),
          )}
        </div>
      </div>
      <div className="panel stat">
        <div className="row muted">Active</div>
        <div className="n mg-stat-date">{s.first_seen ? fmtUtc(s.first_seen, "day") : "—"}</div>
        <div className="l">{s.last_seen ? `last seen ${ago(s.last_seen)}` : "no dates yet"}</div>
      </div>
      {extra && (
        <div className="panel stat mg-stat-accent">
          <div className="row muted">{extra.label}</div>
          <div className="n">{extra.value}</div>
        </div>
      )}
    </div>
  );
}
