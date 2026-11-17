import type { RefObject } from "react";
import type { MenuPoint, NodePosition, TileRef } from "@shared/map/NetworkCanvas";
import type { MapLine } from "@shared/types";
import type { MapCanvasHandlers } from "./useMapCanvas";
import type { MapMenuState } from "./useMapMenu";

/** The right-click menu is this wide; it opens left of the cursor near the map's right edge (pixels). */
const MENU_WIDTH_PX = 220;

/** Where a menu opened at `at` (client pixels) sits inside the map, kept inside its left, top and right edges (a tile
 * whose menu the keyboard opens may reach past them); none without a map. */
function menuSpot(host: HTMLDivElement | null, at: MenuPoint): { x: number; y: number } | null {
  const r = host?.getBoundingClientRect();
  if (!r) return null;
  return { x: Math.max(0, Math.min(at.clientX - r.left, r.width - MENU_WIDTH_PX)), y: Math.max(0, at.clientY - r.top) };
}

/**
 * What a click, right-click, drag or line click on the map does: shift-click selects for a merge,
 * a click opens the system, a right-click opens its menu (or its tile's), a drag saves the new positions
 * (`savePositions`), and a tile's collapse button or summary collapses or expands its subnet.
 */
export function mapCanvasHandlers({
  hostRef,
  setMenu,
  toggleSelect,
  openSystem,
  openLine,
  savePositions,
  toggleTile,
}: {
  hostRef: RefObject<HTMLDivElement | null>;
  setMenu: (m: MapMenuState | null) => void;
  toggleSelect: (id: string) => void;
  openSystem: (id: string) => void;
  openLine: (l: MapLine) => Promise<void>;
  /** Save where a drag put these systems, in one request (`usePositionSave`). */
  savePositions: (moved: readonly NodePosition[]) => void;
  /** Collapse an expanded tile's subnet, or expand a collapsed one. */
  toggleTile: (tile: TileRef) => void;
}): MapCanvasHandlers {
  return {
    onNodeClick: (n, ev) => {
      setMenu(null);
      if (ev.shiftKey) toggleSelect(n.id);
      else openSystem(n.id);
    },
    onNodeContext: (n, ev) => {
      const spot = menuSpot(hostRef.current, ev);
      if (spot) setMenu({ kind: "system", node: n, ...spot });
    },
    onTileMenu: (tile, at) => {
      const spot = menuSpot(hostRef.current, at);
      if (spot) setMenu({ kind: "tile", tile, ...spot });
    },
    onTileToggle: (tile) => {
      setMenu(null);
      toggleTile(tile);
    },
    onNodeDragEnd: savePositions,
    onLineClick: (l) => {
      void openLine(l);
    },
    onBackgroundClick: () => setMenu(null),
  };
}
