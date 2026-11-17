import type { ReactElement } from "react";
import { fmtTime, tacticLabel } from "@shared/format";
import type { ActorSummary } from "@shared/types";

/** What an actor is known for: accepted techniques, the workspaces and systems it touched, and
 * when it was first and last seen. */
export function SummaryView({ s }: { s: ActorSummary }): ReactElement {
  return (
    <div className="actor-summary">
      <div>
        <div className="section-title">Techniques (accepted)</div>
        {s.techniques.length ? (
          <ul className="plain-list">
            {s.techniques.map((t) => (
              <li key={t.id} className="small">
                <span className="mono">{t.id}</span> {t.name}{" "}
                <span className="muted">· {t.tactics.map(tacticLabel).join(", ")}</span>{" "}
                {t.reports > 1 && <span className="badge">{t.reports}</span>}
              </li>
            ))}
          </ul>
        ) : (
          <div className="muted small">None yet.</div>
        )}
      </div>
      <div>
        <div className="section-title">Where</div>
        {s.workspaces.length ? (
          <ul className="plain-list">
            {s.workspaces.map((w) => (
              <li key={w.id} className="small">
                {w.name}{" "}
                <span className="muted">
                  · {w.reports} report{w.reports === 1 ? "" : "s"}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <div className="muted small">Nowhere yet.</div>
        )}
        {s.systems.length > 0 && (
          <div className="small muted" style={{ marginTop: 6 }}>
            Systems: {s.systems.map((x) => x.label).join(", ")}
          </div>
        )}
        <div className="small muted" style={{ marginTop: 6 }}>
          {s.first_seen ? `First seen ${fmtTime(s.first_seen)}` : "Not seen yet"}
          {s.last_seen && s.last_seen !== s.first_seen ? ` · last seen ${fmtTime(s.last_seen)}` : ""}
        </div>
      </div>
    </div>
  );
}
