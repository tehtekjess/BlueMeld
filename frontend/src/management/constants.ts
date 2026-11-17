// Closed sets and their labels as Management sees them: TLP order, version states, report and
// action-request statuses, actor kinds.

/** TLP levels from least to most restricted: the order of the TLP filter chips. */
export const TLP_ORDER = ["CLEAR", "GREEN", "AMBER", "AMBER+STRICT", "RED"] as const;

/** A report version's state, in Management's words. */
export const STATE_LABEL: Readonly<Record<string, string>> = {
  pending: "Awaiting decision",
  accepted: "Accepted",
  returned: "Returned",
  recalled: "Recalled",
  superseded: "Superseded",
};

/** The badge modifier for a version state; states without one show a plain badge. */
export const STATE_BADGE_CLASS: Readonly<Record<string, string>> = {
  pending: "badge-accent",
  accepted: "badge-ok",
  returned: "badge-warn",
  recalled: "badge-danger",
};

/** A label and a badge modifier, for statuses shown as badges. */
export interface StatusBadge {
  label: string;
  cls: string;
}

/** Plain-language status of a report as Management sees it on a live investigation. */
export const LIVE_TTP_STATUS: Readonly<Record<string, StatusBadge>> = {
  with_management: { label: "Awaiting your decision", cls: "badge-accent" },
  accepted: { label: "Accepted", cls: "badge-ok" },
  in_progress: { label: "Being worked on", cls: "badge-outline" },
};

/** Action-request statuses. "Intel cell" is replaced by the organization's own name for it. */
export const AR_STATUS: Readonly<Record<string, StatusBadge>> = {
  raised: { label: "With the Intel cell", cls: "" },
  endorsed: { label: "Awaiting approval", cls: "badge-accent" },
  returned: { label: "Returned for evidence", cls: "badge-warn" },
  declined: { label: "Declined", cls: "badge-danger" },
  approved: { label: "Approved, executing", cls: "badge-info" },
  denied: { label: "Denied", cls: "badge-danger" },
  executed: { label: "Executed", cls: "badge-ok" },
  failed: { label: "Failed", cls: "badge-danger" },
};

/** Action-request statuses still in progress: an urgent request is marked urgent only while in one of these
 * (as in the Intel console and the Gold task list). */
export const OPEN_AR_STATUSES: readonly string[] = ["raised", "endorsed", "approved"];

/** Threat-actor kinds. */
export const ACTOR_KIND_LABEL: Readonly<Record<string, string>> = {
  named: "Named group",
  cluster: "Activity cluster",
  unknown: "Unidentified",
};
