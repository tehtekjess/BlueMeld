import { useMemo, useState, type ReactElement } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { Map as MapIcon } from "lucide-react";
import { useLabels } from "@shared/auth";
import "@shared/map/map.css";
import type { MapData, MapLine } from "@shared/types";
import { Empty } from "@shared/ui/Empty";
import { QueryState } from "@shared/ui/QueryState";
import { CopReleases } from "./cop/CopReleases";
import { CopStage, type ActorOnMap } from "./cop/CopStage";
import { useCopCanvas } from "./cop/useCopCanvas";
import { useCopMap } from "./data";

/** The common operating picture: every known system across the teams, with accepted attack
 * techniques drawn as lines coloured by threat actor, and the releases sent to the teams. */
export function CopPage(): ReactElement {
  const map = useCopMap();
  const data = map.data;
  const [actor, setActor] = useState("");
  const canvas = useCopCanvas(data, actor);
  const actors = useMemo(() => actorsOnMap(data?.lines ?? []), [data]);

  return (
    <div className="page mg-page mg-cop">
      <div className="page-head">
        <CopTitles shared={data?.network_model === "shared_network"} />
        {actors.length > 0 && (
          <select
            className="select mg-ws-select"
            value={actor}
            onChange={(e) => {
              setActor(e.target.value);
              canvas.setLine(null);
            }}
            aria-label="Show one threat actor"
          >
            <option value="">All threat actors</option>
            {actors.map((a) => (
              <option key={a.actor.id} value={a.actor.id}>
                {a.actor.name} ({a.n})
              </option>
            ))}
          </select>
        )}
      </div>
      <CopMapBody map={map}>
        {(d) => <CopStage data={d} canvas={canvas} actors={actors} actor={actor} onActor={setActor} />}
      </CopMapBody>
      <CopReleases />
    </div>
  );
}

/** The actors with technique lines on the map, most lines first. */
function actorsOnMap(lines: MapLine[]): ActorOnMap[] {
  const m = new Map<string, ActorOnMap>();
  for (const l of lines) {
    if (l.layer !== "actor_ttps" || !l.actor) continue;
    const cur = m.get(l.actor.id) ?? { actor: l.actor, n: 0 };
    cur.n += 1;
    m.set(l.actor.id, cur);
  }
  return [...m.values()].sort((a, b) => b.n - a.n);
}

function CopTitles({ shared }: { shared: boolean }): ReactElement {
  const labels = useLabels();
  return (
    <div className="titles">
      <h1>Common operating picture</h1>
      <div className="sub">
        {shared
          ? "One shared network: every team works on the same systems, so the picture is the whole estate."
          : `Each ${(labels.workspace || "team").toLowerCase()} defends its own copy of the network; the picture overlays what they reported on one map, without naming the team.`}
      </div>
    </div>
  );
}

interface CopMapBodyProps {
  map: UseQueryResult<MapData>;
  /** Renders the map itself, once it has loaded and has systems. */
  children: (data: MapData) => ReactElement;
}

/** The map's loading, error and empty states, or the map. A failed refetch keeps the map it had. */
function CopMapBody({ map, children }: CopMapBodyProps): ReactElement {
  const labels = useLabels();
  if (!map.data) return <QueryState query={map} errorTitle="The common operating picture is not available" />;
  if (!map.data.nodes.length)
    return (
      <Empty icon={<MapIcon size={28} />} title="The common operating picture is empty">
        The {labels.intel_cell || "Intel cell"} builds it from the teams' networks.
      </Empty>
    );
  return children(map.data);
}
