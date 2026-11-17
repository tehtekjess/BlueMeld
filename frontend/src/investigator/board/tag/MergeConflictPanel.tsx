// The value already identifies another system: merge the two, open the other, or go back.
import type { ReactElement } from "react";
import { GitMerge } from "lucide-react";
import type { Conflict } from "./useTagActions";

export interface MergeConflictPanelProps {
  conflict: Conflict;
  busy: boolean;
  onMerge: () => void;
  /** Open the other system's panel. */
  onOpenOther: () => void;
  onBack: () => void;
}

export function MergeConflictPanel({
  conflict,
  busy,
  onMerge,
  onOpenOther,
  onBack,
}: MergeConflictPanelProps): ReactElement {
  return (
    <div className="tm-sub">
      <div className="callout callout-warn small">{conflict.message}</div>
      <div className="small">
        Merge <b>{conflict.other.label}</b> into <b>{conflict.picked.label}</b>? They become one system; the merge is an
        alias you can undo from the system panel.
      </div>
      <div className="row" style={{ gap: 6 }}>
        <button type="button" className="btn btn-sm btn-primary" autoFocus onClick={onMerge} disabled={busy}>
          <GitMerge size={13} /> Merge
        </button>
        <button type="button" className="btn btn-sm" onClick={onOpenOther}>
          Open {conflict.other.label}
        </button>
        <span className="spacer" />
        <button type="button" className="btn btn-sm btn-ghost" onClick={onBack}>
          Back
        </button>
      </div>
    </div>
  );
}
