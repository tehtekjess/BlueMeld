import type { ReactElement } from "react";
import { actorColor } from "@shared/format";
import type { ActorRef, MapLine } from "@shared/types";

interface MapLegendProps {
  systemCount: number;
  lines: MapLine[];
  actors: ActorRef[];
  /** The actor whose lines alone are drawn; "" for all. */
  actor: string;
  onActor: (actorId: string) => void;
}

/** The COP map's side panel when no system is picked: counts and the actors, each a filter toggle. */
export function MapLegend({ systemCount, lines, actors, actor, onActor }: MapLegendProps): ReactElement {
  const lineCount = lines.filter((l) => !actor || l.actor?.id === actor).length;
  return (
    <div className="col" style={{ gap: 8 }}>
      <div className="section-title">Legend</div>
      <div className="small muted">
        {systemCount} COP systems · {lineCount} accepted TTP lines. Lines are coloured by actor and never name the
        reporting team.
      </div>
      {actors.length ? (
        <ul className="plain-list">
          {actors.map((a) => (
            <li key={a.id} className="row small" style={{ gap: 6 }}>
              <span className="actor-dot" style={{ background: actorColor(a.id, a.is_default) }} />
              <button type="button" className="linklike" onClick={() => onActor(actor === a.id ? "" : a.id)}>
                {a.name}
              </button>
              <span className="muted">{lines.filter((l) => l.actor?.id === a.id).length}</span>
            </li>
          ))}
        </ul>
      ) : (
        <div className="muted small">
          No accepted TTP reports land on COP systems yet. Reports appear here once their systems are linked to the COP
          and Management accepts them.
        </div>
      )}
      <div className="muted small">Click a system for details.</div>
    </div>
  );
}
