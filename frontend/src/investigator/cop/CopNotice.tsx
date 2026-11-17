// The "COP release available" banner at the top of the workspace; it opens the import dialog.
import { useState, type ReactElement } from "react";
import { Cloud, X } from "lucide-react";
import { Button } from "@shared/ui/Button";
import type { WorkspaceRelease } from "@shared/types";
import { useCopReleases } from "../data";
import { ImportDialog } from "./ImportDialog";
import { dismissKey, needsImport, pendingSummary } from "./releases";

/** Not dismissed this session (a private window remembers nothing, so it always shows). */
function notDismissed(r: WorkspaceRelease): boolean {
  try {
    return !sessionStorage.getItem(dismissKey(r));
  } catch {
    return true;
  }
}

/** A banner for the newest release that needs importing, until it is imported or dismissed. */
export function CopNotice({ wsId }: { wsId: string }): ReactElement {
  const q = useCopReleases(wsId);
  const [open, setOpen] = useState<string | null>(null);
  const [, bump] = useState(0);
  const r = (q.data ?? []).find((x) => needsImport(x) && notDismissed(x));
  const dismiss = (rel: WorkspaceRelease) => {
    try {
      sessionStorage.setItem(dismissKey(rel), "1");
    } catch {
      /* storage blocked: the dismissal is not remembered and the notice stays */
    }
    bump((n) => n + 1);
  };
  return (
    <>
      {r && (
        <div className="cop-notice" role="status">
          <Cloud size={15} />
          <span className="grow">
            <b>COP release v{r.number} available:</b> {pendingSummary(r)}
            <span className="muted hide-sm"> · {r.title}</span>
          </span>
          <Button size="sm" variant="primary" onClick={() => setOpen(r.id)}>
            Review and import
          </Button>
          <Button
            size="sm"
            variant="ghost"
            icon={<X size={14} />}
            aria-label="Dismiss for now"
            title="Dismiss for now"
            onClick={() => dismiss(r)}
          />
        </div>
      )}
      {open && <ImportDialog wsId={wsId} releaseId={open} onClose={() => setOpen(null)} />}
    </>
  );
}
