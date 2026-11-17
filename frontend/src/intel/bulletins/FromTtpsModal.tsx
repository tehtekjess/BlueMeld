import { useState, type ReactElement } from "react";
import { useLabels } from "@shared/auth";
import { toast, toastError } from "@shared/toast";
import { Button } from "@shared/ui/Button";
import { Modal } from "@shared/ui/Modal";
import { draftFromReports, useReleasableReports } from "./data";
import { TtpPickList } from "./TtpPickList";

interface FromTtpsModalProps {
  onClose: () => void;
  /** Called with the new draft's id. */
  onCreated: (id: string) => void;
}

/** Pick TTP reports to prefill a draft: their techniques and confirmed IOCs (never other
 * observables). */
export function FromTtpsModal({ onClose, onCreated }: FromTtpsModalProps): ReactElement {
  const labels = useLabels();
  const [sel, setSel] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [scope, setScope] = useState("accepted,with_management");
  const q = useReleasableReports(scope);
  // only the picked reports the chosen scope lists count: a report picked under another scope stays picked
  // (it comes back with that scope) but is neither counted nor sent while it is not shown
  const shown = new Set((q.data ?? []).map((t) => t.id));
  const picked = sel.filter((id) => shown.has(id));
  const create = async () => {
    setBusy(true);
    try {
      const b = await draftFromReports(picked);
      toast("Draft created from the selected reports");
      onCreated(b.id);
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      wide
      title="New from TTP reports"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={busy} disabled={!picked.length} onClick={create}>
            Draft from {picked.length} report{picked.length === 1 ? "" : "s"}
          </Button>
        </>
      }
    >
      <p className="muted small">
        Techniques and confirmed IOCs are copied into the draft; unvetted observables never are. You choose what to
        release; nothing names the source {labels.workspace.toLowerCase()}.
      </p>
      <select
        className="select"
        style={{ width: 280, marginBottom: 8 }}
        value={scope}
        onChange={(e) => setScope(e.target.value)}
        aria-label="Which reports"
      >
        <option value="accepted,with_management">Accepted or with {labels.management}</option>
        <option value="accepted">Accepted only</option>
        <option value="accepted,with_management,external_review,intel_review,submitted">
          Anything past submission
        </option>
      </select>
      <TtpPickList reports={q} sel={sel} onChange={setSel} />
    </Modal>
  );
}
