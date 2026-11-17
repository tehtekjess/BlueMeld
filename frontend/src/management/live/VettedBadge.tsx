import type { ReactElement } from "react";
import { ShieldCheck } from "lucide-react";

/** "vetted" (part of a report Management has received) or "working" (the team's work in progress). */
export function VettedBadge({ vetted }: { vetted: boolean }): ReactElement {
  return vetted ? (
    <span className="badge badge-ok" title="Part of a report you have received">
      <ShieldCheck size={10} /> vetted
    </span>
  ) : (
    <span className="badge badge-outline" title="The team's work in progress; not yet in a report you have received">
      working
    </span>
  );
}
