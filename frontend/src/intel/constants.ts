// Values shared by several Intel pages. HTTP statuses come from `HTTP_STATUS` in @shared/api.

/** "Under review" pipeline statuses that are with the Intel cell. */
export const WITH_INTEL: ReadonlySet<string> = new Set(["submitted", "intel_review"]);

/** TLP markings, least to most restricted. */
export const TLP_OPTIONS = ["CLEAR", "GREEN", "AMBER", "AMBER+STRICT", "RED"] as const;

/** The marking a new brief, release or bulletin starts from. */
export const DEFAULT_TLP = "AMBER";

/** Action-request statuses that still need someone to act. */
export const OPEN_ACTION_STATUSES: readonly string[] = ["raised", "endorsed", "approved"];
