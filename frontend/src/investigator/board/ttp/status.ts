// What a TTP report's status means for the team on this board: whether it can be edited here,
// and, when not, why.
import type { TTPReport, TTPStatus } from "@shared/types";
import { canEdit, type BoardApi } from "../ctx";

/** Statuses in which the report is with a reviewer: frozen for the team. */
export const UNDER_REVIEW: ReadonlySet<string> = new Set([
  "submitted",
  "intel_review",
  "external_review",
  "with_management",
]);

/** The display names the reasons use (the organization's labels, with their defaults). */
export interface ReasonLabels {
  intel: string;
  management: string;
}

const REVIEW_REASON = (_t: TTPReport, l: ReasonLabels): string =>
  `Frozen while the ${l.intel} reviews it. Comment below; it unlocks if it is returned.`;

/** Why a report in this status can't be edited. */
const STATUS_REASON: Partial<Record<TTPStatus, (t: TTPReport, l: ReasonLabels) => string>> = {
  with_management: (_t, l) =>
    `Frozen while ${l.management} decides on it. Comment below; the ${l.intel} can return it to you.`,
  submitted: REVIEW_REASON,
  intel_review: REVIEW_REASON,
  external_review: REVIEW_REASON,
  accepted: (t) =>
    `Accepted${t.current_version ? ` as v${t.current_version.number}` : ""}. A lead can reopen it to send an update.`,
  withdrawn: (t) => `Withdrawn${t.withdrawn_reason ? `: ${t.withdrawn_reason}` : ""}.`,
};

/** The report belongs to another board (it came along with an adjacent board's events). */
export function isElsewhere(t: TTPReport, b: Pick<BoardApi, "invId">): boolean {
  return t.investigation_id !== b.invId;
}

/** The team can edit the report here: it is editable, the team may edit this board, and it is
 * this board's report. */
export function editableHere(t: TTPReport | undefined, b: Pick<BoardApi, "invId" | "perms">): boolean {
  if (!t?.editable) return false;
  return canEdit(b) && !isElsewhere(t, b);
}

/** Why the report is read-only here, or "" when it isn't. */
export function lockedReason(t: TTPReport, b: Pick<BoardApi, "invId" | "perms">, labels: ReasonLabels): string {
  if (isElsewhere(t, b)) {
    const home = t.investigations.find((i) => i.id === t.investigation_id);
    return `This report belongs to ${home ? `#${home.number} ${home.title}` : "another board"}; edit it there.`;
  }
  const byStatus = STATUS_REASON[t.raw_status];
  if (byStatus) return byStatus(t, labels);
  return canEdit(b) ? "" : "Read-only on this board.";
}
