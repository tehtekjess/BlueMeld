import { useMemo, useState, type ReactElement, type RefObject } from "react";
import { Maximize, ZoomIn, ZoomOut } from "lucide-react";
import { Button } from "@shared/ui/Button";
import { Empty } from "@shared/ui/Empty";
import type { NetworkCanvas } from "@shared/map/NetworkCanvas";
import { ZOOM } from "@shared/map/canvasModel";
import { DeviceLegend } from "@shared/map/DeviceLegend";
import type { ActorRef, CopSystem, MapData } from "@shared/types";
import { SearchBox } from "../common/SearchBox";
import { COP_LAYERS, LAYER_LABEL } from "./constants";
import { CopSystemModal } from "./CopSystemModal";
import { useCopSystems } from "./data";
import { MapLegend } from "./MapLegend";
import { mapActors, visibleNodes } from "./mapNodes";
import { PickedSystem } from "./PickedSystem";
import { useCopCanvas } from "./useCopCanvas";

interface CopMapProps {
  map: MapData;
}

/** The COP map tab: layer and actor filters, the canvas, and a side panel with the picked system
 * or the legend. */
export function CopMap({ map }: CopMapProps): ReactElement {
  const [layers, setLayers] = useState<Record<string, boolean>>({ baseline: true, red_infra: true, actor_ttps: true });
  const [actor, setActor] = useState("");
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<CopSystem | null>(null);
  const systems = useCopSystems();
  const actors = useMemo(() => mapActors(map), [map]);
  const nodes = useMemo(() => visibleNodes(map, layers), [map, layers]);
  const { hostRef, canvasRef, picked } = useCopCanvas({
    map,
    nodes,
    showActorTtps: layers.actor_ttps,
    actor,
    search,
  });
  const lines = map.lines ?? [];
  return (
    <div className="cop-map-wrap">
      <MapFilters
        layers={layers}
        onLayers={setLayers}
        actor={actor}
        onActor={setActor}
        actors={actors}
        lineCount={lines.length}
        search={search}
        onSearch={setSearch}
      />
      <div className="cop-map-grid">
        <div className="cop-canvas panel">
          {!map.nodes.length && (
            <div className="cop-empty">
              <Empty title="The COP is empty">
                Build it from a CMDB CSV, or promote team discoveries from Link candidates.
              </Empty>
            </div>
          )}
          <div ref={hostRef} className="cop-canvas-host" />
          <CanvasTools canvasRef={canvasRef} />
        </div>
        <aside className="panel panel-pad cop-side">
          {picked ? (
            <PickedSystem node={picked} systems={systems} onEdit={setEditing} />
          ) : (
            <MapLegend systemCount={map.nodes.length} lines={lines} actors={actors} actor={actor} onActor={setActor} />
          )}
        </aside>
      </div>
      <DeviceLegend nodes={map.nodes} strip />
      {editing && <CopSystemModal system={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

interface MapFiltersProps {
  layers: Record<string, boolean>;
  onLayers: (layers: Record<string, boolean>) => void;
  actor: string;
  onActor: (actorId: string) => void;
  actors: ActorRef[];
  /** Every actor line on the map. */
  lineCount: number;
  search: string;
  onSearch: (search: string) => void;
}

function MapFilters({
  layers,
  onLayers,
  actor,
  onActor,
  actors,
  lineCount,
  search,
  onSearch,
}: MapFiltersProps): ReactElement {
  return (
    <div className="intel-filters">
      {COP_LAYERS.map((l) => (
        <label key={l} className="check">
          <input type="checkbox" checked={layers[l]} onChange={(e) => onLayers({ ...layers, [l]: e.target.checked })} />{" "}
          {LAYER_LABEL[l]}
        </label>
      ))}
      <select
        className="select"
        style={{ width: 200 }}
        value={actor}
        onChange={(e) => onActor(e.target.value)}
        aria-label="Actor filter"
        disabled={!layers.actor_ttps}
      >
        <option value="">All actors ({lineCount} lines)</option>
        {actors.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name}
          </option>
        ))}
      </select>
      <SearchBox value={search} onChange={onSearch} placeholder="Find a system" />
    </div>
  );
}

function CanvasTools({ canvasRef }: { canvasRef: RefObject<NetworkCanvas | null> }): ReactElement {
  return (
    <div className="cop-canvas-tools">
      <Button
        size="sm"
        icon={<ZoomIn size={14} />}
        aria-label="Zoom in"
        onClick={() => canvasRef.current?.zoomBy(ZOOM.step)}
      />
      <Button
        size="sm"
        icon={<ZoomOut size={14} />}
        aria-label="Zoom out"
        onClick={() => canvasRef.current?.zoomBy(1 / ZOOM.step)}
      />
      <Button size="sm" icon={<Maximize size={14} />} aria-label="Fit" onClick={() => canvasRef.current?.fit(null)} />
    </div>
  );
}
