import type { ReactElement } from "react";
import type { TeamStatus } from "../types";
import { cx } from "../ui/cx";

/** The status dot's class for each team-facing status code. */
const TTP_STATUS_CLS: Record<string, string> = {
  draft: "status-draft",
  under_review: "status-under-review",
  returned: "status-returned",
  accepted: "status-accepted",
  withdrawn: "status-merged",
};

/** A TTP report's team-facing status ("Under review") as a pill. */
export function TtpStatusPill({ status }: { status: TeamStatus }): ReactElement {
  return <span className={cx("status", TTP_STATUS_CLS[status.code] || `status-${status.code}`)}>{status.label}</span>;
}
