import { useState, type ReactElement } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Check, CheckCircle2, CornerUpLeft, HelpCircle } from "lucide-react";
import { api } from "@shared/api";
import { toast, toastError } from "@shared/toast";
import type { VersionDetail } from "@shared/types";
import { Button } from "@shared/ui/Button";
import { mk } from "../data";
import { ExportMenu } from "./ExportMenu";

/** The dialogs a decision opens. */
export type DecisionDialog = "accept" | "return" | "update";

interface DecisionPanelProps {
  v: VersionDetail;
  onDialog: (dialog: DecisionDialog) => void;
}

/** Management's decision on a version (accept or return, or request an update once accepted),
 * acknowledgement, and exports. */
export function DecisionPanel({ v, onDialog }: DecisionPanelProps): ReactElement {
  return (
    <div className="panel mg-decide">
      {v.can_decide && (
        <>
          <div className="mg-decide-title">Your decision</div>
          <Button variant="primary" size="lg" icon={<CheckCircle2 size={18} />} onClick={() => onDialog("accept")}>
            Accept
          </Button>
          <Button size="lg" icon={<CornerUpLeft size={18} />} onClick={() => onDialog("return")}>
            Return with feedback
          </Button>
        </>
      )}
      {v.can_request_update && (
        <>
          <div className="mg-decide-title">Accepted</div>
          <Button size="lg" icon={<HelpCircle size={18} />} onClick={() => onDialog("update")}>
            Request an update
          </Button>
        </>
      )}
      {!v.can_decide && !v.can_request_update && <div className="muted small">{undecidableReason(v)}</div>}
      <div className="mg-decide-row">
        <AcknowledgeButton v={v} />
        <ExportMenu versionId={v.id} tlp={v.tlp} />
      </div>
    </div>
  );
}

/** Why there is nothing to decide on this version. */
function undecidableReason(v: VersionDetail): string {
  if (v.state === "pending") return "This version is no longer awaiting a decision.";
  if (v.is_current) return `This version is ${v.state}.`;
  return "A newer version of this report exists; decide on that one.";
}

function AcknowledgeButton({ v }: { v: VersionDetail }): ReactElement {
  const qc = useQueryClient();
  const [acking, setAcking] = useState(false);
  if (v.acknowledged)
    return (
      <span className="badge badge-ok">
        <Check size={12} /> Acknowledged
      </span>
    );
  const acknowledge = async (): Promise<void> => {
    setAcking(true);
    try {
      await api.post(`/management/versions/${v.id}/acknowledge`, {});
      toast("Acknowledged");
      void qc.invalidateQueries({ queryKey: mk.all });
    } catch (e) {
      toastError(e);
    } finally {
      setAcking(false);
    }
  };
  return (
    <Button icon={<Check size={15} />} busy={acking} onClick={acknowledge}>
      Acknowledge
    </Button>
  );
}
