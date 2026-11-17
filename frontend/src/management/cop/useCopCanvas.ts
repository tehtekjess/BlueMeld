// The COP's network canvas: created once the map has loaded, fed the map and the actor-technique
// lines, and highlighting (and zooming to) one actor's systems when an actor is chosen.
import { useEffect, useRef, useState, type RefObject } from "react";
import { NetworkCanvas } from "@shared/map/NetworkCanvas";
import type { MapData, MapLine } from "@shared/types";

export interface CopCanvas {
  /** The element the canvas draws into. */
  hostRef: RefObject<HTMLDivElement | null>;
  /** The canvas, once created; null before the map loads and after unmount. */
  canvasRef: RefObject<NetworkCanvas | null>;
  /** The technique line the user clicked, for the detail panel. */
  line: MapLine | null;
  setLine: (line: MapLine | null) => void;
}

/** The canvas for `data`, with `actor`'s systems highlighted ("" = every actor). The canvas exists while the map has
 * systems to draw (its host is on the page only then), however the data arrived: a map that loads empty gets its
 * canvas when a refetch brings systems, and a failed refetch keeps the map it had. The view fits everything only
 * the first time, and fits an actor's systems only when the actor is chosen: a refetch never moves the camera. */
export function useCopCanvas(data: MapData | undefined, actor: string): CopCanvas {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<NetworkCanvas | null>(null);
  const fitted = useRef(false);
  /** The actor the view was last fitted to, so a refetch with the same actor leaves the camera alone. */
  const fittedActor = useRef("");
  const [line, setLine] = useState<MapLine | null>(null);
  const hasSystems = !!data?.nodes.length;

  useEffect(() => {
    if (!hostRef.current || !hasSystems) return;
    const c = new NetworkCanvas(hostRef.current, {
      interactive: true,
      draggable: false,
      tooltip: true,
      onLineClick: (l) => setLine(l),
      onBackgroundClick: () => setLine(null),
    });
    canvasRef.current = c;
    fitted.current = false;
    fittedActor.current = "";
    return () => {
      c.destroy();
      canvasRef.current = null;
    };
  }, [hasSystems]);

  useEffect(() => {
    const c = canvasRef.current;
    if (!c || !data) return;
    c.setData(data);
    c.setLines(data.lines ?? [], { ttp: false, events: false, actor_ttps: true, actorFilter: actor || null });
    if (!fitted.current) {
      fitted.current = true;
      c.fit(null, false);
    }
    showActor(c, data, actor, actor !== fittedActor.current);
    fittedActor.current = actor;
  }, [data, actor, hasSystems]);

  return { hostRef, canvasRef, line, setLine };
}

/** Highlight `actor`'s systems ("" = none), fitting the view to them when the actor was just chosen. */
function showActor(c: NetworkCanvas, data: MapData, actor: string, chosen: boolean): void {
  const ids = systemsOf(data.lines ?? [], actor);
  c.highlight(actor ? ids : []);
  if (actor && chosen && ids.size) c.fit([...ids]);
}

/** Every system on `actor`'s technique lines (every actor's when `actor` is ""). */
function systemsOf(lines: MapLine[], actor: string): Set<string> {
  const ids = new Set<string>();
  for (const l of lines.filter((x) => !actor || x.actor?.id === actor))
    for (const x of [l.from, l.to, ...(l.affected ?? [])]) if (x) ids.add(x);
  return ids;
}
