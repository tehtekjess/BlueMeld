import type { ReactElement } from "react";
import { Expand, ZoomIn, ZoomOut } from "lucide-react";
import { actorColor } from "@shared/format";
import { ZOOM } from "@shared/map/canvasModel";
import { DeviceLegend } from "@shared/map/DeviceLegend";
import type { ActorRef, MapData } from "@shared/types";
import { cx } from "@shared/ui/cx";
import { CopLineDetail } from "./CopLineDetail";
import type { CopCanvas } from "./useCopCanvas";

/** An actor with technique lines on the map, and how many. */
export interface ActorOnMap {
  actor: ActorRef;
  n: number;
}

interface CopStageProps {
  data: MapData;
  canvas: CopCanvas;
  actors: ActorOnMap[];
  /** The actor shown alone ("" = every actor). */
  actor: string;
  onActor: (actorId: string) => void;
}

/** The map with zoom buttons, a legend whose actors filter the lines, and the clicked line's detail. */
export function CopStage({ data, canvas, actors, actor, onActor }: CopStageProps): ReactElement {
  const zoom = canvas.canvasRef;
  const nodeLabel = (id: string | null): string | null =>
    id ? data.nodes.find((n) => n.id === id)?.label || "unknown system" : null;
  return (
    <>
      <div className="mg-cop-stage">
        <div className="mg-cop-canvas" ref={canvas.hostRef} />
        <div className="nm-zoom">
          <button onClick={() => zoom.current?.zoomBy(ZOOM.step)} aria-label="Zoom in">
            <ZoomIn size={15} />
          </button>
          <button onClick={() => zoom.current?.zoomBy(1 / ZOOM.step)} aria-label="Zoom out">
            <ZoomOut size={15} />
          </button>
          <button onClick={() => zoom.current?.fit(null)} aria-label="Fit all">
            <Expand size={15} />
          </button>
        </div>
        <div className="nm-legend mg-cop-legend">
          {actors.map((a) => (
            <button
              key={a.actor.id}
              type="button"
              className={cx("mg-legend-actor", actor === a.actor.id && "on", actor && actor !== a.actor.id && "off")}
              onClick={() => onActor(actor === a.actor.id ? "" : a.actor.id)}
              aria-pressed={actor === a.actor.id}
            >
              <i
                style={{
                  background: actorColor(a.actor.id, a.actor.is_default),
                  borderColor: actorColor(a.actor.id, a.actor.is_default),
                }}
              />
              {a.actor.name}
            </button>
          ))}
          <span>
            <i className="st-compromised" /> affected
          </span>
          <span>
            <i className="st-contained" /> contained
          </span>
        </div>
        {canvas.line && <CopLineDetail line={canvas.line} nodeLabel={nodeLabel} onClose={() => canvas.setLine(null)} />}
      </div>
      <DeviceLegend nodes={data.nodes} strip className="mg-cop-devices" />
    </>
  );
}
