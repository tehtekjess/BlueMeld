import type { Labels } from "@shared/types";

/** What each API client scope allows, in the organization's own words for its cells, boards and releases. */
export function scopeHints(labels: Labels): Record<string, string> {
  const investigations = (labels.investigations || "investigations").toLowerCase();
  const bulletins = (labels.bulletins || "Bulletins").toLowerCase();
  return {
    "reports:read": `Read ${investigations}, TTP reports, versions, ${bulletins} and people`,
    "events:read": "Read timeline events and replays",
    "observables:read": "Read observables (IPs, domains, hashes, accounts…) and IOC flags",
    "systems:read": "Read systems, network maps and delivered COP releases",
    "reports:review": "Review TTP reports as an external pipeline stage",
    "links:write": "Write investigation links (e.g. same_campaign)",
    "bulletins:draft": `Draft ${bulletins} for the ${labels.intel_cell || "Intel cell"}`,
    "actions:approve": "Approve action requests (with a stage that may approve)",
    "actions:execute": "Record approved action requests as executed or failed",
    "investigations:create": `Open ${investigations} via intake and import IOCs`,
    "feed:read": "Pull the event feed",
  };
}
