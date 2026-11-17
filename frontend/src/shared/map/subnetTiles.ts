// Which subnet tiles the map draws: one per subnet in each column its systems sit in, red, grey or
// blue, and what each tile says.
import type { Band, MapNode, Subnet } from "../types";

/** One subnet's systems in one column. */
export interface SubnetTile {
  /** The column the systems sit in: their own band. */
  band: Band;
  subnetId: string;
  members: MapNode[];
}

/** A subnet's own space. A replay or COP release recorded before subnets had a band carries only
 * `is_blue`: blue when it was set, else grey. */
export function subnetBand(s: Subnet): Band {
  return s.band ?? (s.is_blue ? "blue" : "grey");
}

/** The subnet whose tile a system sits in: its own, else that of the nearest host up its "runs on" chain, in the same
 * column, that has one (a VM with no subnet sits with its host); null for none. The layout places systems by the same
 * rule (environment/map_layout.py `_effective_subnet`). */
function tileSubnetOf(n: MapNode, byId: ReadonlyMap<string, MapNode>): string | null {
  const seen = new Set<string>();
  let cur: MapNode | undefined = n;
  while (cur?.band === n.band && !seen.has(cur.id)) {
    if (cur.subnet_id) return cur.subnet_id;
    seen.add(cur.id);
    cur = cur.runs_on_id ? byId.get(cur.runs_on_id) : undefined;
  }
  return null;
}

/** The subnet whose tile each system sits in, by system id (`tileSubnetOf`); systems in no tile are left out. */
export function tileSubnets(nodes: readonly MapNode[]): Map<string, string> {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const out = new Map<string, string>();
  for (const n of nodes) {
    const subnet = tileSubnetOf(n, byId);
    if (subnet) out.set(n.id, subnet);
  }
  return out;
}

/** The systems in a subnet, by the column they sit in and their subnet, in the order first met. A
 * system whose band a person set away from its subnet's makes a second tile of that subnet, in its
 * own column; a guest with no subnet sits in its host's tile (`tileSubnets`). */
export function subnetTiles(nodes: readonly MapNode[]): SubnetTile[] {
  const subnetOf = tileSubnets(nodes);
  const tiles = new Map<string, SubnetTile>();
  for (const n of nodes) {
    const subnetId = subnetOf.get(n.id);
    if (!subnetId) continue;
    const key = `${n.band} ${subnetId}`;
    const tile = tiles.get(key) ?? { band: n.band, subnetId, members: [] };
    tile.members.push(n);
    tiles.set(key, tile);
  }
  return [...tiles.values()];
}

/** A tile's label: "{name} · {CIDR}", the CIDR alone for a subnet without a name, and nothing for
 * a subnet the map has no details of. */
export function subnetLabel(s: Subnet | undefined): string {
  if (!s) return "";
  return s.name ? `${s.name} · ${s.cidr}` : s.cidr;
}
