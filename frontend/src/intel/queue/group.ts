// The review queue's filters and its two-level grouping.
import type { ActorRef, IntelTTPRow } from "@shared/types";
import { WITH_INTEL } from "../constants";

export const QUEUE_FILTERS = ["waiting", "held", "external", "management", "all"] as const;
export type QueueFilter = (typeof QUEUE_FILTERS)[number];
export type GroupBy = "workspace" | "actor";

/** What each queue filter keeps. "waiting" matches the nav count: with the Intel cell, not held. */
export const QUEUE_MATCH: Readonly<Record<QueueFilter, (t: IntelTTPRow) => boolean>> = {
  waiting: (t) => WITH_INTEL.has(t.status) && !t.held,
  held: (t) => t.held,
  external: (t) => t.status === "external_review",
  management: (t) => t.status === "with_management",
  all: () => true,
};

/** The filter named in the URL; "waiting" when none (or an unknown one) is named. */
export function parseQueueFilter(value: string | null): QueueFilter {
  return QUEUE_FILTERS.find((f) => f === value) ?? "waiting";
}

/** The queue rows the filters keep: by filter, workspace, and a search over key, title, technique and actor. */
export function filterQueue(all: IntelTTPRow[], filter: QueueFilter, ws: string, q: string): IntelTTPRow[] {
  let r = all.filter(QUEUE_MATCH[filter]);
  if (ws) r = r.filter((t) => t.workspace_id === ws);
  if (!q.trim()) return r;
  const s = q.toLowerCase();
  return r.filter((t) =>
    [t.title, t.key, t.attack_id || "", t.technique?.name || "", t.threat_actor?.name || ""].some((x) =>
      x.toLowerCase().includes(s),
    ),
  );
}

/** One sub-group: the reports of one workspace (or actor) inside a group. */
export interface SubGroup {
  key: string;
  label: string;
  actor: ActorRef | null;
  rows: IntelTTPRow[];
}

/** One group of the queue, with its sub-groups. */
export interface Group extends Omit<SubGroup, "rows"> {
  count: number;
  sub: SubGroup[];
}

interface Axis {
  key: (t: IntelTTPRow) => string;
  label: (t: IntelTTPRow) => string;
  /** The actor to show for the group; null when grouping by workspace. */
  actor: (t: IntelTTPRow) => ActorRef | null;
}

const AXES: Readonly<Record<GroupBy, Axis>> = {
  workspace: { key: (t) => t.workspace_id, label: (t) => t.workspace_name, actor: () => null },
  actor: {
    key: (t) => t.threat_actor?.id || "none",
    label: (t) => t.threat_actor?.name || "No actor",
    actor: (t) => t.threat_actor,
  },
};
const OTHER_AXIS: Readonly<Record<GroupBy, GroupBy>> = { workspace: "actor", actor: "workspace" };

/** Two-level grouping: workspace then actor, or actor then workspace. Order follows the queue
 * (oldest submitted first). */
export function groupQueue(rows: IntelTTPRow[], by: GroupBy): Group[] {
  const outer = AXES[by];
  const inner = AXES[OTHER_AXIS[by]];
  const groups = new Map<string, Group>();
  for (const t of rows) {
    const key = outer.key(t);
    let g = groups.get(key);
    if (!g) {
      g = { key, label: outer.label(t), actor: outer.actor(t), count: 0, sub: [] };
      groups.set(key, g);
    }
    g.count++;
    const subKey = inner.key(t);
    let s = g.sub.find((x) => x.key === subKey);
    if (!s) {
      s = { key: subKey, label: inner.label(t), actor: inner.actor(t), rows: [] };
      g.sub.push(s);
    }
    s.rows.push(t);
  }
  return [...groups.values()];
}
