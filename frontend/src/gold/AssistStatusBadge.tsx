import type { ReactElement } from "react";
import { cx } from "@shared/ui/cx";
import { ASSIST_STATUS } from "./data";

/** An assistance request's status (open, answered, resolved) as a coloured badge. */
export function AssistStatusBadge({ status }: { status: string }): ReactElement {
  const known = ASSIST_STATUS[status];
  return <span className={cx("badge", known?.cls)}>{known?.label || status}</span>;
}
