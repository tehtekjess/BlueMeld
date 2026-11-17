import { useEffect, useRef, type RefObject } from "react";
import { useLabels } from "@shared/auth";
import { investigationNouns } from "@shared/map/canvasTooltip";
import { NetworkCanvas, type CanvasOptions, type LineOptions } from "@shared/map/NetworkCanvas";
import type { MapData, MapLine } from "@shared/types";
import { saveLayers, type MapLayers } from "./mapState";

/** Room for the toolbar above the map and the device key on its right (pixels). */
const MAP_INSET_TOP_PX = 56;
const MAP_INSET_RIGHT_PX = 216;

/** What the canvas reports. Read when it calls back, so they may change on every render. */
export type MapCanvasHandlers = Required<
  Pick<
    CanvasOptions,
    | "onNodeClick"
    | "onNodeContext"
    | "onNodeDragEnd"
    | "onLineClick"
    | "onBackgroundClick"
    | "onTileMenu"
    | "onTileToggle"
  >
>;

interface MapCanvasInput {
  /** Where the canvas goes. */
  hostRef: RefObject<HTMLDivElement | null>;
  /** The canvas exists while the map has loaded and no replay is open. */
  isSuccess: boolean;
  replay: boolean;
  /** Goes up when the map must draw its data again though the data has not changed (`usePositionSave`). */
  redraws: number;
  data: MapData | undefined;
  lines: MapLine[];
  layers: MapLayers;
  /** Only this threat actor's lines; empty for every actor. */
  actor: string;
  selected: string[];
  /** The systems the search finds; none while there is no search. */
  matches: readonly string[];
  /** The subnets drawn as one summary each. */
  collapsed: ReadonlySet<string>;
  handlers: MapCanvasHandlers;
}

/** The canvas's callbacks, which read the latest handlers when they are called. */
function canvasCallbacks(latest: RefObject<{ handlers: MapCanvasHandlers }>): MapCanvasHandlers {
  const h = (): MapCanvasHandlers => latest.current.handlers;
  return {
    onNodeClick: (n, ev) => h().onNodeClick(n, ev),
    onNodeContext: (n, ev) => h().onNodeContext(n, ev),
    onNodeDragEnd: (moved) => h().onNodeDragEnd(moved),
    onLineClick: (l, ev) => h().onLineClick(l, ev),
    onBackgroundClick: () => h().onBackgroundClick(),
    onTileMenu: (tile, at) => h().onTileMenu(tile, at),
    onTileToggle: (tile) => h().onTileToggle(tile),
  };
}

/**
 * The network map canvas in `hostRef` (returned as a ref), kept in step with the data, the line layers, the selection,
 * the collapsed subnets and the search. The chosen layers are remembered in this browser.
 */
export function useMapCanvas({
  hostRef,
  isSuccess,
  replay,
  redraws,
  data,
  lines,
  layers,
  actor,
  selected,
  matches,
  collapsed,
  handlers,
}: MapCanvasInput): RefObject<NetworkCanvas | null> {
  const canvasRef = useRef<NetworkCanvas | null>(null);
  const nouns = investigationNouns(useLabels());
  // The canvas is built once per load; these refs give its callbacks and the data effect the latest values.
  const latest = useRef({ handlers, lines, lineOpts: lineOptions(layers, actor), nouns, collapsed });
  latest.current = { handlers, lines, lineOpts: lineOptions(layers, actor), nouns, collapsed };

  useEffect(() => {
    const host = hostRef.current;
    if (!host || replay || !isSuccess) return;
    const c = new NetworkCanvas(host, {
      interactive: true,
      draggable: true,
      insetTop: MAP_INSET_TOP_PX,
      insetRight: MAP_INSET_RIGHT_PX,
      investigationNouns: latest.current.nouns,
      ...canvasCallbacks(latest),
    });
    canvasRef.current = c;
    return () => {
      c.destroy();
      canvasRef.current = null;
    };
  }, [hostRef, replay, isSuccess]);

  useEffect(() => {
    const c = canvasRef.current;
    if (!c || !data) return;
    c.setCollapsed(latest.current.collapsed);
    c.setData(data);
    c.setLines(data.lines ?? [], latest.current.lineOpts);
  }, [data, replay, isSuccess, redraws]);

  useEffect(() => {
    canvasRef.current?.setLines(latest.current.lines, lineOptions(layers, actor));
    saveLayers(layers);
  }, [layers, actor]);

  useEffect(() => {
    canvasRef.current?.setSelected(selected);
  }, [selected, data, replay]);

  useEffect(() => {
    canvasRef.current?.setCollapsed(collapsed);
  }, [collapsed, data, replay]);

  useMapSearch(canvasRef, { matches, data, replay });
  return canvasRef;
}

/** What the search last brought into view: on which canvas, from which data, and which systems (`matchKey`). */
interface SearchFit {
  canvas: NetworkCanvas | null;
  data: MapData | undefined;
  key: string;
}

/** The systems a search found, as one key, whatever order they come in. */
function matchKey(matches: readonly string[]): string {
  return [...matches].sort().join(" ");
}

/**
 * Highlights the systems the search found (a collapsed subnet's summary counts its own), and brings them into view: for
 * a new search, when an update to the map changes which systems match, and on the canvas built again after a replay,
 * but not on every update, so the camera stays where the person moved it.
 */
function useMapSearch(
  canvasRef: RefObject<NetworkCanvas | null>,
  { matches, data, replay }: { matches: readonly string[]; data: MapData | undefined; replay: boolean },
): void {
  const fitted = useRef<SearchFit>({ canvas: null, data: undefined, key: "" });
  useEffect(() => {
    const c = canvasRef.current;
    if (!c || !data) return;
    c.highlight(matches);
    const key = matchKey(matches);
    const last = fitted.current;
    const sameMatchesUpdated = last.canvas === c && last.data !== data && last.key === key;
    fitted.current = { canvas: c, data, key };
    if (matches.length && !sameMatchesUpdated) c.fit([...matches]);
  }, [canvasRef, matches, data, replay]);
}

function lineOptions(layers: MapLayers, actor: string): LineOptions {
  return { ttp: layers.ttp, events: layers.events, actorFilter: actor || null };
}
