// What came of a check, as a badge: quiet for nothing found, a warning for a check that couldn't be run.
import type { ReactElement } from "react";
import type { CheckMeta } from "../types";
import { cx } from "../ui/cx";
import { outcomeText } from "./checks";
import "./checks.css";

export function CheckOutcomeBadge({ check }: { check: CheckMeta }): ReactElement {
  return (
    <span className={cx("badge", check.outcome === "could_not_check" ? "badge-warn" : "check-nothing")}>
      {outcomeText(check)}
    </span>
  );
}
