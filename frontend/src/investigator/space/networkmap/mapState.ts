// The network map view's small pure pieces: the remembered layers, the threat actors on the map's
// TTP lines, finding systems by name, address or role, and which subnets are collapsed.

import { tileSubnets } from "@shared/map/subnetTiles";
import type { ActorRef, MapLine, MapNode } from "@shared/types";
import {
  isIdList,
  NO_CHOICES,
  readStored,
  writeStored,
  type ChoiceStore,
  type CollapseChoices,
} from "../collapseChoices";

const LAYERS_KEY = "bluemeld.map.layers";

/** Which line layers the map shows. */
export interface MapLayers {
  ttp: boolean;
  events: boolean;
}

const DEFAULT_LAYERS: MapLayers = { ttp: true, events: false };

/** The layers the viewer chose last time in this browser, or TTP reports only. */
export function loadLayers(): MapLayers {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(LAYERS_KEY) || "null");
    if (typeof v === "object" && v !== null && "ttp" in v && typeof v.ttp === "boolean")
      return { ttp: v.ttp, events: "events" in v && v.events === true };
  } catch {
    /* unreadable or blocked storage: use the default */
  }
  return { ...DEFAULT_LAYERS };
}

/** Remembers the layers in this browser (not at all in a private window). */
export function saveLayers(layers: MapLayers): void {
  try {
    localStorage.setItem(LAYERS_KEY, JSON.stringify(layers));
  } catch {
    /* private window: not remembered */
  }
}

/** A threat actor on the map, with how many TTP lines it has. */
export interface ActorCount extends ActorRef {
  n: number;
}

/** The actors behind the map's TTP lines, named actors first, then by how many lines they have. */
export function actorsOnLines(lines: readonly MapLine[]): ActorCount[] {
  const m = new Map<string, ActorCount>();
  for (const l of lines) {
    if (l.layer === "events" || !l.actor) continue;
    const cur = m.get(l.actor.id);
    if (cur) cur.n += 1;
    else m.set(l.actor.id, { ...l.actor, n: 1 });
  }
  return [...m.values()].sort((a, b) => Number(a.is_default) - Number(b.is_default) || b.n - a.n);
}

function idsText(n: MapNode): string {
  return (n.identifiers ?? []).map((i) => (typeof i === "string" ? i : i.value)).join(" ");
}

/** The systems whose name, identifiers or role contain `search` (already trimmed and lower-cased). */
export function matchingNodeIds(nodes: readonly MapNode[], search: string): string[] {
  return nodes
    .filter(
      (n) =>
        n.label.toLowerCase().includes(search) ||
        idsText(n).toLowerCase().includes(search) ||
        (n.role || "").toLowerCase().includes(search),
    )
    .map((n) => n.id);
}

// ---- collapsed subnets ----------------------------------------------------------------------------

/** Where the viewer's collapsed and expanded subnets of a workspace's map are kept in this browser. */
export function collapseKey(wsId: string): string {
  return `bluemeld.map.collapsed.${wsId}`;
}

/** The viewer's choices for workspace `wsId` in this browser; none when nothing (or nothing readable) is stored. */
export function loadCollapse(wsId: string): CollapseChoices {
  const v = readStored(collapseKey(wsId));
  if (typeof v === "object" && v !== null && "collapsed" in v && "expanded" in v) {
    const { collapsed, expanded } = v;
    if (isIdList(collapsed) && isIdList(expanded)) return { collapsed, expanded };
  }
  return NO_CHOICES;
}

/** Remembers the choices in this browser (not at all in a private window). */
export function saveCollapse(wsId: string, choices: CollapseChoices): void {
  writeStored(collapseKey(wsId), { collapsed: choices.collapsed, expanded: choices.expanded });
}

/** The map's collapse choices, one `{collapsed, expanded}` record per workspace. */
export const MAP_COLLAPSE_STORE: ChoiceStore = Object.freeze({ load: loadCollapse, save: saveCollapse });

/** A subnet without a choice starts expanded, except one of more than `subnetOver` systems on a map of more than
 * `mapOver`, which starts collapsed. */
export const COLLAPSE_DEFAULT = Object.freeze({ mapOver: 500, subnetOver: 20 });

/** Whether each subnet starts collapsed (`COLLAPSE_DEFAULT`), by subnet id. */
export type SubnetDefaults = ReadonlyMap<string, boolean>;

/** How many of the map's systems each subnet's tiles hold (a guest with no subnet of its own counts in its host's). */
export function subnetSizes(nodes: readonly MapNode[]): Map<string, number> {
  const sizes = new Map<string, number>();
  for (const subnet of tileSubnets(nodes).values()) sizes.set(subnet, (sizes.get(subnet) ?? 0) + 1);
  return sizes;
}

/**
 * `defaults`, with one for each subnet in `sizes` that has none yet, decided on the map as it is now (`systems`
 * systems); `defaults` itself when every subnet has one. A subnet's default is decided once, when the map first shows
 * it, so an update that changes the map's size or the subnet's does not collapse or expand it under the viewer.
 */
export function decideDefaults(
  defaults: SubnetDefaults,
  { sizes, systems }: { sizes: ReadonlyMap<string, number>; systems: number },
): SubnetDefaults {
  const fresh = [...sizes].filter(([id]) => !defaults.has(id));
  if (!fresh.length) return defaults;
  const large = systems > COLLAPSE_DEFAULT.mapOver;
  return new Map([
    ...defaults,
    ...fresh.map(([id, size]) => [id, large && size > COLLAPSE_DEFAULT.subnetOver] as const),
  ]);
}

/** Which of these subnets are drawn collapsed: the viewer's own choice for each, else its default. */
export function collapsedSubnets(
  subnetIds: Iterable<string>,
  { defaults, choices }: { defaults: SubnetDefaults; choices: CollapseChoices },
): Set<string> {
  const expanded = new Set(choices.expanded);
  const collapsed = new Set(choices.collapsed);
  const out = new Set<string>();
  for (const id of subnetIds) {
    if (expanded.has(id)) continue;
    if (collapsed.has(id) || defaults.get(id) === true) out.add(id);
  }
  return out;
}

/** Which of these systems (the search's matches, the selection) are hidden inside collapsed subnets, a guest with no
 * subnet of its own in its host's: how many, and which subnets they are in. */
export function hiddenSystems(
  nodes: readonly MapNode[],
  { ids, collapsed }: { ids: readonly string[]; collapsed: ReadonlySet<string> },
): { count: number; subnets: string[] } {
  const subnetOf = tileSubnets(nodes);
  const inside = ids.flatMap((id) => {
    const subnet = subnetOf.get(id);
    return subnet && collapsed.has(subnet) ? [subnet] : [];
  });
  return { count: inside.length, subnets: [...new Set(inside)] };
}
