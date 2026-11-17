import type { ReactElement } from "react";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { Button } from "@shared/ui/Button";
import { cx } from "@shared/ui/cx";
import type { DraftGap } from "@shared/types";

interface GapLineProps {
  gap: DraftGap;
  onWaive: () => void;
  /** Offer Waive on a waivable open item (the Intel lead only). */
  canWaive: boolean;
}

/** One version check item: what is missing, whether it was waived, and Waive. */
export function GapLine({ gap, onWaive, canWaive }: GapLineProps): ReactElement {
  return (
    <div className={cx("ve-gap", gap.waived && "waived")}>
      {gap.waived ? <CheckCircle2 size={14} className="ok" /> : <AlertTriangle size={14} className="warn" />}
      <div className="grow">
        <div className="small">{gap.text}</div>
        {gap.waived && <div className="tiny muted">Waived: {gap.waiver_reason}</div>}
        {!gap.waivable && !gap.waived && <div className="tiny muted">Cannot be waived</div>}
      </div>
      {!gap.waived && gap.waivable && canWaive && (
        <Button size="sm" variant="ghost" onClick={onWaive}>
          Waive
        </Button>
      )}
    </div>
  );
}
