// Redrawing only what moved. Every shape drawn from systems' positions (a subnet tile, a host frame, an edge, a line)
// is registered under the ids it follows: systems, or the summary of a collapsed subnet. A drag then redraws the
// shapes of what it moves and leaves the rest of the map alone.
//
// Measured in jsdom on 2,000 systems with 600 lines and 800 edges (scaleTestKit.ts): redrawing the whole layout on
// each drag move took 45 to 60 ms a move (80 ms in a browser); redrawing only what moved takes about 0.04 ms for one
// system and 0.1 ms for a tile of 17. NetworkCanvas.scale.test.ts pins the behaviour.

/** A shape's update from the positions as they are now. */
export type Redraw = () => void;

/** The shapes to redraw when systems move, by the ids they follow. Groups redraw in the order they were named, so a
 * line drawn to a collapsed subnet's summary meets the summary where it has just moved to. */
export class RedrawIndex {
  private readonly groups = new Map<string, Map<string, Redraw[]>>();

  constructor(order: readonly string[]) {
    for (const group of order) this.groups.set(group, new Map());
  }

  /** Forget a group's shapes, before it is drawn again. */
  clear(group: string): void {
    this.groups.get(group)?.clear();
  }

  /** Run `redraw` whenever any of `ids` moves. */
  add(group: string, ids: Iterable<string>, redraw: Redraw): void {
    const byId = this.groups.get(group);
    if (!byId) throw new Error(`No redraw group ${group}`);
    for (const id of ids) {
      const list = byId.get(id);
      if (list) list.push(redraw);
      else byId.set(id, [redraw]);
    }
  }

  /** Redraw every shape that follows any of `ids`, each once, group by group; returns how many were redrawn. */
  run(ids: ReadonlySet<string>): number {
    let count = 0;
    for (const byId of this.groups.values()) {
      const due = new Set<Redraw>();
      for (const id of ids) for (const redraw of byId.get(id) ?? []) due.add(redraw);
      for (const redraw of due) redraw();
      count += due.size;
    }
    return count;
  }
}
