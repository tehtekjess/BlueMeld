import type { ReactElement } from "react";
import type { TeamStatus } from "../types";
import { kebab } from "./cx";

/** A team-facing status ("Under review") as a pill; the dot's colour comes from `status-<code>`. */
export function StatusPill({ status }: { status: TeamStatus }): ReactElement {
  return <span className={`status status-${kebab(status.code)}`}>{status.label}</span>;
}
