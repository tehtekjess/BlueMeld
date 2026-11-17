import type { ReactElement } from "react";
import { actorColor } from "@shared/format";
import { cx } from "@shared/ui/cx";
import type { ActorCount } from "./mapState";

interface MapLegendProps {
  /** The threat actors on the TTP lines; their chips filter the lines. Empty to show no chips. */
  actors: readonly ActorCount[];
  showActors: boolean;
  actor: string;
  setActor: (id: string) => void;
  /** The organization's name for Management. */
  management: string;
}

/** The key under the map: what each system state looks like, and the actor colours of the TTP lines. */
export function MapLegend({ actors, showActors, actor, setActor, management }: MapLegendProps): ReactElement {
  return (
    <div className="nm-legend">
      <span>
        <i className="st-untouched" /> Untouched
      </span>
      <span>
        <i className="st-touched" /> Touched
      </span>
      <span>
        <i className="st-compromised" /> Compromised
      </span>
      <span>
        <i className="st-contained" /> Contained
      </span>
      {showActors && (
        <span className="nmv-actors">
          {actors.map((a) => (
            <button
              key={a.id}
              type="button"
              className={cx("nmv-actor-chip", actor === a.id && "active")}
              onClick={() => setActor(actor === a.id ? "" : a.id)}
              title={actor === a.id ? "Show every actor" : `Only ${a.name}`}
            >
              <i className="nmv-swatch" style={{ background: actorColor(a.id, a.is_default) }} /> {a.name}
            </button>
          ))}
          <span className="faint">dashed: not yet with {management}</span>
        </span>
      )}
      <span className="faint hide-sm">Shift-click to select · right-click to reclassify</span>
    </div>
  );
}
