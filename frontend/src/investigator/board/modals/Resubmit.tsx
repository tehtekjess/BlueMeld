// Resubmit a returned action request with more evidence.
import { useState, type ReactElement } from "react";
import { api } from "@shared/api";
import { AutoTextarea } from "@shared/ui/AutoTextarea";
import { Button } from "@shared/ui/Button";
import { Field } from "@shared/ui/Field";
import { Modal } from "@shared/ui/Modal";
import { QueryState } from "@shared/ui/QueryState";
import { toastError } from "@shared/toast";
import type { ActionRequest } from "@shared/types";
import { useEvidence } from "../../data";

export interface ResubmitProps {
  ar: ActionRequest;
  invId: string;
  onClose: () => void;
  onSaved: () => void;
}

/** Resubmit a returned action request with a new justification and evidence. */
export function Resubmit({ ar, invId, onClose, onSaved }: ResubmitProps): ReactElement {
  const evidence = useEvidence(invId);
  const [just, setJust] = useState(ar.justification);
  const [ev, setEv] = useState<string[]>(ar.evidence_ids);
  const [busy, setBusy] = useState(false);
  const evList = (evidence.data ?? []).filter((e) => !e.tombstoned);
  const resubmit = async (): Promise<void> => {
    setBusy(true);
    try {
      await api.patch(`/action-requests/${ar.id}`, { justification: just, evidence_ids: ev });
      onSaved();
      onClose();
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Resubmit action request"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={busy} onClick={resubmit}>
            Resubmit
          </Button>
        </>
      }
    >
      {ar.intel_note && <div className="callout callout-warn small">{ar.intel_note}</div>}
      <Field label="Justification">
        <AutoTextarea minRows={3} value={just} onChange={(e) => setJust(e.target.value)} />
      </Field>
      {/* only the failure: while loading, as when there is none, no evidence is listed */}
      {evidence.isError && <QueryState query={evidence} errorTitle="Could not load the evidence" />}
      <div className="ev-pick">
        {evList.map((e) => (
          <label key={e.id} className="check small">
            <input
              type="checkbox"
              checked={ev.includes(e.id)}
              onChange={(x) => setEv(x.target.checked ? [...ev, e.id] : ev.filter((i) => i !== e.id))}
            />{" "}
            {e.caption || e.filename || e.id}
          </label>
        ))}
      </div>
    </Modal>
  );
}
