import { useRef, useState, type RefObject } from "react";
import type { TileRef } from "@shared/map/NetworkCanvas";
import type { MapNode } from "@shared/types";
import { useEscapeLayer } from "@shared/ui/escapeLayer";
import { useOutsidePress } from "@shared/ui/useOutsidePress";

/** The right-click menu: the system or the subnet tile it is for, and where it opens inside the map (pixels). */
export type MapMenuState =
  { kind: "system"; node: MapNode; x: number; y: number } | { kind: "tile"; tile: TileRef; x: number; y: number };

/** The right-click menu, and the element it is drawn in. */
export interface MapMenu {
  menu: MapMenuState | null;
  setMenu: (m: MapMenuState | null) => void;
  menuRef: RefObject<HTMLDivElement | null>;
}

/** The right-click menu's state. It closes on Escape and on any click outside it. */
export function useMapMenu(): MapMenu {
  const [menu, setMenu] = useState<MapMenuState | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const open = !!menu;
  useEscapeLayer(() => setMenu(null), open);
  useOutsidePress([menuRef], () => setMenu(null), { active: open });
  return { menu, setMenu, menuRef };
}
