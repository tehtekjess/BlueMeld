import { useState, type ReactElement } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { api } from "@shared/api";
import { toast, toastError } from "@shared/toast";
import type { BriefVersion } from "@shared/types";
import { Button } from "@shared/ui/Button";
import { mk } from "../data";

/** Acknowledge a brief (or show that this user did), and a reminder that briefs are frozen. */
export function BriefAcknowledge({ b }: { b: BriefVersion }): ReactElement {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const acknowledge = async (): Promise<void> => {
    setBusy(true);
    try {
      await api.post(`/management/actor-brief-versions/${b.id}/acknowledge`);
      toast("Acknowledged");
      void qc.invalidateQueries({ queryKey: mk.brief(b.id) });
      void qc.invalidateQueries({ queryKey: mk.dashboard });
      void qc.invalidateQueries({ queryKey: ["mgmt", "acks"] });
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="panel mg-decide">
      {b.acknowledged ? (
        <span className="badge badge-ok">
          <Check size={12} /> You acknowledged this brief
        </span>
      ) : (
        <Button variant="primary" size="lg" icon={<Check size={18} />} busy={busy} onClick={acknowledge}>
          Acknowledge
        </Button>
      )}
      <div className="small muted">This brief is frozen: later reports go into a new version.</div>
    </div>
  );
}
