import { useState, type ReactElement } from "react";
import { Hand } from "lucide-react";
import { useLabels } from "@shared/auth";
import { toast, toastError } from "@shared/toast";
import { Button } from "@shared/ui/Button";
import { claimReport } from "./data";

interface ClaimButtonProps {
  /** The report to claim. */
  id: string;
  onDone: () => void;
}

/** Claim a submitted report for Intel review. */
export function ClaimButton({ id, onDone }: ClaimButtonProps): ReactElement {
  const labels = useLabels();
  const [busy, setBusy] = useState(false);
  const claim = async () => {
    setBusy(true);
    try {
      await claimReport(id);
      toast(`Claimed: the report is in ${labels.intel_cell} review`);
      onDone();
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button size="sm" variant="primary" icon={<Hand size={14} />} busy={busy} onClick={claim}>
      Claim
    </Button>
  );
}
