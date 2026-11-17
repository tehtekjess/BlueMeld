import type { ReactElement } from "react";
import { Archive } from "lucide-react";
import { fmtTime } from "./format";

/** The strip every area shows under its top bar while the incident is archived read-only (SPEC 2.20). */
export function ArchivedBanner({ archivedAt }: { archivedAt: string }): ReactElement {
  return (
    <div className="archived-banner">
      <Archive size={15} aria-hidden />
      <span>Archived {fmtTime(archivedAt)}: this incident is read-only</span>
    </div>
  );
}
