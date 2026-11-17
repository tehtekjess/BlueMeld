import type { ReactElement } from "react";
import { useLabels } from "@shared/auth";
import type { ActionRequest } from "@shared/types";
import { AR_STATUS } from "../constants";

/** Inside the Approve or Deny dialog: the request is no longer awaiting approval (someone else decided it, or
 * the Intel cell took it back), so the decision will be refused. Nothing while it still awaits approval. */
export function DecidedNotice({ a }: { a: ActionRequest }): ReactElement | null {
  const labels = useLabels();
  if (a.status === "endorsed") return null;
  const label = (AR_STATUS[a.status]?.label ?? a.status).replace("Intel cell", labels.intel_cell || "Intel cell");
  return (
    <div className="callout callout-warn small" role="alert">
      This request is no longer awaiting approval: it is now {label.toLowerCase()}.
      {a.decided_by_name ? ` ${a.decided_by_name} decided it.` : ""}
    </div>
  );
}
