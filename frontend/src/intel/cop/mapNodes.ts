// Pure helpers for the COP map: identifiers, search, actors, and the visible layers.
import type { ActorRef, MapData, MapNode } from "@shared/types";

/** A node's identifier values (the map sends plain strings or {type, value} objects). */
export function identifierValues(n: MapNode): string[] {
  const ids: readonly (string | { type: string; value: string })[] = n.identifiers ?? [];
  return ids.map((i) => (typeof i === "string" ? i : i.value));
}

/** Whether the node's label, role or an identifier contains `s` (lower case). */
export function matchesSearch(n: MapNode, s: string): boolean {
  return (
    n.label.toLowerCase().includes(s) ||
    (n.role || "").toLowerCase().includes(s) ||
    identifierValues(n).some((v) => v.toLowerCase().includes(s))
  );
}

/** The actors that have lines on the map, once each. */
export function mapActors(map: MapData | undefined): ActorRef[] {
  const m = new Map<string, ActorRef>();
  for (const l of map?.lines ?? []) if (l.actor?.id) m.set(l.actor.id, l.actor);
  return [...m.values()];
}

/** The nodes whose layer is switched on; a node without a layer is baseline. */
export function visibleNodes(map: MapData | undefined, layers: Readonly<Record<string, boolean>>): MapNode[] {
  return (map?.nodes ?? []).filter((n) => layers[n.layer || "baseline"] !== false);
}
