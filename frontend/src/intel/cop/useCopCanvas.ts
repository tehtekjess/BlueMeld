import { useEffect, useRef, useState, type RefObject } from "react";
import { NetworkCanvas } from "@shared/map/NetworkCanvas";
import type { MapData, MapNode } from "@shared/types";
import { matchesSearch } from "./mapNodes";

interface CopCanvasOptions {
  map: MapData | undefined;
  /** The nodes on the layers that are switched on. */
  nodes: MapNode[];
  showActorTtps: boolean | undefined;
  /** Draw only this actor's lines; "" for every actor. */
  actor: string;
  search: string;
}

/** The canvas host element, the canvas once it exists, and the node clicked last. */
export interface CopCanvas {
  hostRef: RefObject<HTMLDivElement | null>;
  canvasRef: RefObject<NetworkCanvas | null>;
  picked: MapNode | null;
}

/** The COP map's canvas: created once the map has loaded, fed the visible nodes and actor lines,
 * and highlighting (and fitting to) the systems that match the search. */
export function useCopCanvas({ map, nodes, showActorTtps, actor, search }: CopCanvasOptions): CopCanvas {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<NetworkCanvas | null>(null);
  const [picked, setPicked] = useState<MapNode | null>(null);
  const hasMap = !!map;

  useEffect(() => {
    if (!hostRef.current || !hasMap) return;
    const c = new NetworkCanvas(hostRef.current, {
      interactive: true,
      draggable: false,
      tooltip: true,
      onNodeClick: (n) => setPicked(n),
      onBackgroundClick: () => setPicked(null),
    });
    canvasRef.current = c;
    return () => {
      c.destroy();
      canvasRef.current = null;
    };
  }, [hasMap]);

  useEffect(() => {
    const c = canvasRef.current;
    if (!c || !map) return;
    c.setData({ nodes, world: map.world, edges: map.edges, subnets: map.subnets });
    c.setLines(map.lines ?? [], {
      ttp: false,
      events: false,
      actor_ttps: showActorTtps,
      actorFilter: actor || null,
    });
  }, [map, nodes, showActorTtps, actor]);

  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const s = search.trim().toLowerCase();
    if (!s) {
      c.highlight([]);
      return;
    }
    const ids = nodes.filter((n) => matchesSearch(n, s)).map((n) => n.id);
    c.highlight(ids);
    if (ids.length) c.fit(ids);
  }, [search, nodes]);

  return { hostRef, canvasRef, picked };
}
