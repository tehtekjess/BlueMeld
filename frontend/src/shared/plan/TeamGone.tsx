import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import { useLabels } from "@shared/auth";
import { Empty } from "@shared/ui/Empty";

/** A link to the plan of a team that isn't in this incident (removed, or mistyped). */
export function TeamGone(): ReactElement {
  const one = (useLabels().workspace || "team").toLowerCase();
  return (
    <div className="panel">
      <Empty title="Plan not found">
        That {one} isn't in this incident. <Link to="/plan">Open another {one}'s plan</Link>.
      </Empty>
    </div>
  );
}
