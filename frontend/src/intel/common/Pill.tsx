import type { ReactElement, ReactNode } from "react";
import { cx } from "@shared/ui/cx";

interface PillProps {
  children: ReactNode;
  tone?: "danger" | "warn" | "ok" | "info" | "accent" | "intel";
}

/** A badge in one of the status tones. */
export function Pill({ children, tone }: PillProps): ReactElement {
  return <span className={cx("badge", tone && `badge-${tone}`)}>{children}</span>;
}
