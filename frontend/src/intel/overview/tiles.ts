// The Overview's count tiles. Each tile counts what the screen it opens shows under the same filter.
import type { Labels } from "@shared/types";

/** GET /intel/overview. */
export interface OverviewData {
  ttp_statuses: Record<string, number>;
  /** With the Intel cell and not held: the Queue's Waiting filter and the nav count. */
  waiting_for_review: number;
  held: number;
  action_requests: Record<string, number>;
  urgent_actions: number;
  bulletin_drafts: number;
  ioc_candidates: number;
  proposed_actors: number;
  open_investigations: number;
}

/** One count on the Overview, linking to the screen that lists it. */
export interface Tile {
  label: string;
  n: number;
  to: string;
  tone?: "urgent" | "attention";
}

/** The tiles, in display order. */
export function overviewTiles(ov: OverviewData, labels: Labels): Tile[] {
  const s = ov.ttp_statuses;
  return [
    { label: "TTP reports waiting for review", n: ov.waiting_for_review, to: "/queue" },
    { label: "Held TTP reports", n: ov.held, to: "/queue?filter=held" },
    { label: `With ${labels.management}`, n: s.with_management ?? 0, to: "/versions" },
    {
      label: labels.external_stage ? `With the ${labels.external_stage.toLowerCase()}` : "With an external stage",
      n: s.external_review ?? 0,
      to: "/queue?filter=external",
    },
    { label: "Accepted TTP reports", n: s.accepted ?? 0, to: "/queue?view=all&status=accepted" },
    { label: "Urgent action requests", n: ov.urgent_actions, to: "/actions", tone: "urgent" },
    { label: "Awaiting endorsement", n: ov.action_requests.raised ?? 0, to: "/actions" },
    {
      label: `Endorsed, awaiting ${labels.management}`,
      n: ov.action_requests.endorsed ?? 0,
      to: "/actions?tab=endorsed",
    },
    { label: "IOC candidates to vet", n: ov.ioc_candidates, to: "/iocs", tone: "attention" },
    { label: "Proposed actors to curate", n: ov.proposed_actors, to: "/actors?show=proposed", tone: "attention" },
    {
      label: `Open ${(labels.investigations || "investigations").toLowerCase()}`,
      n: ov.open_investigations,
      to: "/investigations",
    },
    { label: `${labels.bulletin} drafts`, n: ov.bulletin_drafts, to: "/bulletins" },
  ];
}

/** The tile's classes: its tone shows only while there is something to count. */
export function tileClass(t: Tile): string {
  const urgent = t.tone === "urgent" && t.n > 0 ? " urgent" : "";
  const attention = t.tone === "attention" && t.n > 0 ? " attention" : "";
  return `panel stat intel-tile${urgent}${attention}`;
}
