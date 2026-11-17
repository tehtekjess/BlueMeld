import { useMemo, useState } from "react";
import type { TileRef } from "@shared/map/NetworkCanvas";
import type { MapNode } from "@shared/types";
import { useCollapseChoices } from "../collapseChoices";
import { collapsedSubnets, decideDefaults, MAP_COLLAPSE_STORE, subnetSizes, type SubnetDefaults } from "./mapState";

/** Which subnets the map draws as one summary each, and how the viewer changes that. */
export interface MapCollapse {
  collapsed: ReadonlySet<string>;
  /** The subnets with systems on the map. */
  subnetIds: readonly string[];
  /** Collapse (or expand) these subnets: the viewer's own choice, remembered in this browser. */
  setCollapsed: (ids: readonly string[], collapse: boolean) => void;
  /** Expand a collapsed tile's subnet, or collapse an expanded one: the viewer's own choice. */
  toggle: (tile: TileRef) => void;
}

const NO_DEFAULTS: SubnetDefaults = new Map();

/** Each subnet's default for this load of workspace `wsId`'s map: decided when the map first shows the subnet, and
 * kept while the map changes (`decideDefaults`). */
function useSubnetDefaults(wsId: string, sizes: ReadonlyMap<string, number>, systems: number): SubnetDefaults {
  const [kept, setKept] = useState({ wsId, defaults: NO_DEFAULTS });
  const defaults = decideDefaults(kept.wsId === wsId ? kept.defaults : NO_DEFAULTS, { sizes, systems });
  // Remembered while rendering, so the first drawing of a subnet already has its default.
  if (kept.wsId !== wsId || kept.defaults !== defaults) setKept({ wsId, defaults });
  return defaults;
}

/**
 * The map's collapsed subnets: the viewer's choices for workspace `wsId`, remembered in this browser, and the default
 * for the rest (expanded, except a large subnet on a large map; `COLLAPSE_DEFAULT`), decided once for each subnet when
 * the map first shows it after opening.
 */
export function useMapCollapse(wsId: string, nodes: readonly MapNode[] | undefined): MapCollapse {
  const { choices, choose } = useCollapseChoices(wsId, MAP_COLLAPSE_STORE);
  const sizes = useMemo(() => subnetSizes(nodes ?? []), [nodes]);
  const defaults = useSubnetDefaults(wsId, sizes, nodes?.length ?? 0);
  const collapsed = useMemo(() => collapsedSubnets(sizes.keys(), { defaults, choices }), [sizes, defaults, choices]);
  const subnetIds = useMemo(() => [...sizes.keys()], [sizes]);
  const toggle = (tile: TileRef): void => choose([tile.subnetId], !tile.collapsed);
  return { collapsed, subnetIds, setCollapsed: choose, toggle };
}
