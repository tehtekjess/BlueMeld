import { useState, type ReactElement } from "react";
import { FilePenLine, Forward } from "lucide-react";
import { ApiError, errorDetail, errorText, HTTP_STATUS } from "@shared/api";
import { useLabels } from "@shared/auth";
import { toast, toastError } from "@shared/toast";
import { Button } from "@shared/ui/Button";
import { Modal } from "@shared/ui/Modal";
import type { TTPReport } from "@shared/types";
import { forwardedTo } from "../version/forwarding";
import { forwardReport } from "./data";

interface ForwardModalProps {
  t: TTPReport;
  isLead: boolean;
  onClose: () => void;
  /** Called after the forward succeeds, before the dialog closes. */
  onDone: () => void;
  /** Open the version check (the lead's way to clear open items). */
  onNeedsVersion: () => void;
}

/** Forward the report to the next stage. Into Management only the lead can, after the version check. */
export function ForwardModal({ t, isLead, onClose, onDone, onNeedsVersion }: ForwardModalProps): ReactElement {
  const labels = useLabels();
  const [busy, setBusy] = useState(false);
  const refused = (e: unknown) => {
    if (errorDetail(e, HTTP_STATUS.conflict)?.gaps) {
      toast("The version check has open items; fix them on the version check page", { error: true });
      onClose();
      if (isLead) onNeedsVersion();
    } else if (e instanceof ApiError && e.status === HTTP_STATUS.forbidden) {
      toast(`${errorText(e)}. Ask the ${labels.intel_cell} lead to run the version check and forward.`, {
        error: true,
      });
    } else toastError(e);
  };
  const go = async () => {
    setBusy(true);
    try {
      const res = await forwardReport(t.id);
      // the Intel cell may be the last stage: then the forward accepted the report as this version
      toast(forwardedTo(res.version, res.version?.state === "accepted", undefined, labels.management));
      onDone();
      onClose();
    } catch (e) {
      refused(e);
    } finally {
      setBusy(false);
    }
  };
  const openVersionCheck = () => {
    onClose();
    onNeedsVersion();
  };
  return (
    <Modal
      title={`Forward ${t.key}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          {isLead && (
            <Button icon={<FilePenLine size={14} />} onClick={openVersionCheck}>
              Open the version check
            </Button>
          )}
          <Button variant="primary" busy={busy} onClick={go} icon={<Forward size={14} />}>
            Forward now
          </Button>
        </>
      }
    >
      <p>
        {t.key} leaves the {labels.intel_cell} queue for the next pipeline stage. Into {labels.management}, forwarding
        creates an immutable version (management text, TLP, change note, event descriptions, and the replay); only the{" "}
        {labels.intel_cell} lead can do that, after the version check passes.
      </p>
      {t.current_version && (
        <p className="muted small">
          Latest version: v{t.current_version.number} ({t.current_version.state}). The next forward creates the next
          version.
        </p>
      )}
    </Modal>
  );
}
