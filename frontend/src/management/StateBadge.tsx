import type { ReactElement } from "react";
import { cx } from "@shared/ui/cx";
import { STATE_BADGE_CLASS, STATE_LABEL } from "./constants";

/** A report version's state as a badge ("Awaiting decision", "Accepted", …). */
export function StateBadge({ state }: { state: string }): ReactElement {
  return <span className={cx("badge", STATE_BADGE_CLASS[state])}>{STATE_LABEL[state] || state}</span>;
}
