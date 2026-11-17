import { useState, type ReactElement } from "react";
import { api } from "@shared/api";
import { useLabels } from "@shared/auth";
import { toast, toastError } from "@shared/toast";
import { AutoTextarea } from "@shared/ui/AutoTextarea";
import { Button } from "@shared/ui/Button";
import { Field } from "@shared/ui/Field";
import { Modal } from "@shared/ui/Modal";
import type { Version } from "@shared/types";

interface RecallModalProps {
  version: Pick<Version, "id" | "number" | "title">;
  onClose: () => void;
  /** Called after the recall succeeds, before the dialog closes. */
  onDone: () => void;
}

/** Recall a version (Intel lead): the report goes back to the team and Management is told why. */
export function RecallModal({ version, onClose, onDone }: RecallModalProps): ReactElement {
  const labels = useLabels();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const recall = async () => {
    setBusy(true);
    try {
      await api.post(`/intel/versions/${version.id}/recall`, { reason });
      toast(`v${version.number} recalled; ${labels.management} has been notified`);
      onDone();
      onClose();
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={`Recall v${version.number}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="danger" busy={busy} disabled={!reason.trim()} onClick={recall}>
            Recall version
          </Button>
        </>
      }
    >
      <p>
        {version.title}: the report goes back to the team for correction and {labels.management} is notified with your
        reason. The next forward creates the next version.
      </p>
      <Field label="Reason (sent to the team and to management)">
        <AutoTextarea value={reason} onChange={(e) => setReason(e.target.value)} minRows={3} autoFocus />
      </Field>
    </Modal>
  );
}
