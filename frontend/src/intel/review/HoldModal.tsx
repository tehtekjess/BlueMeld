import { useState, type ReactElement } from "react";
import { useLabels } from "@shared/auth";
import { toast, toastError } from "@shared/toast";
import { AutoTextarea } from "@shared/ui/AutoTextarea";
import { Button } from "@shared/ui/Button";
import { Field } from "@shared/ui/Field";
import { Modal } from "@shared/ui/Modal";
import type { TTPReport } from "@shared/types";
import { holdReport } from "./data";

interface HoldModalProps {
  t: TTPReport;
  onClose: () => void;
  /** Called after the change succeeds, before the dialog closes. */
  onDone: () => void;
}

/** Hold the report with the Intel cell (a card on the team's board says so, without the note), or release the hold. */
export function HoldModal({ t, onClose, onDone }: HoldModalProps): ReactElement {
  const labels = useLabels();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const held = !!t.held;
  const toggle = async () => {
    setBusy(true);
    try {
      await holdReport(t.id, !held, note);
      toast(held ? "Hold released" : "Report held");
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
      title={held ? "Release the hold" : `Hold ${t.key}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={busy} onClick={toggle}>
            {held ? "Release" : "Hold"}
          </Button>
        </>
      }
    >
      <p className="muted small">
        {held
          ? "The report returns to the waiting queue."
          : `The report stays with the ${labels.intel_cell}, flagged as held (for example, waiting on another team's report). A card on the team's board says it is on hold; your note stays internal.`}
      </p>
      <Field label="Internal note (optional)">
        <AutoTextarea value={note} onChange={(e) => setNote(e.target.value)} minRows={2} />
      </Field>
    </Modal>
  );
}
