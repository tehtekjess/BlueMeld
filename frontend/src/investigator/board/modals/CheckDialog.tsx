// "Log a check": record that a search found nothing, or couldn't be run, so nobody runs it again.
import { useState, type ReactElement } from "react";
import { api, errorText } from "@shared/api";
import { useLabels } from "@shared/auth";
import { toast } from "@shared/toast";
import type { Card } from "@shared/types";
import { Button } from "@shared/ui/Button";
import { Modal } from "@shared/ui/Modal";
import { useSubmit } from "@shared/ui/useSubmit";
import { checkBody, checkReady, emptyCheck, type CheckForm } from "./checkDraft";
import { CheckFields } from "./CheckFields";
import { Failure } from "./Failure";

export interface CheckDialogProps {
  invId: string;
  onClose: () => void;
  /** Refetch the board once the check is logged. */
  onSaved: () => void;
}

/** Log a check on the board as a card of its own: what was looked for, where, and what came of it. A failure
 * keeps everything typed, and says why. */
export function CheckDialog({ invId, onClose, onSaved }: CheckDialogProps): ReactElement {
  const [form, setForm] = useState<CheckForm>(emptyCheck);
  const [failure, setFailure] = useState<string | null>(null);
  const management = useLabels().management || "Management";
  const ready = checkReady(form);
  const save = useSubmit(
    async () => {
      setFailure(null);
      await api.post<Card>(`/investigations/${invId}/checks`, checkBody(form));
      toast("Check logged on the board");
      onSaved();
      onClose();
    },
    { ready, onError: (e) => setFailure(`Nothing was logged: ${errorText(e)}`) },
  );
  const footer = (
    <>
      <Button onClick={onClose}>Cancel</Button>
      <Button variant="primary" busy={save.busy} disabled={!ready} onClick={() => void save.submit()}>
        Log check
      </Button>
    </>
  );
  return (
    <Modal title="Log a check" onClose={onClose} footer={footer}>
      <p className="muted small">
        A search that found nothing, or one you couldn't run, is worth keeping: the team, the coach and {management} see
        it, so nobody runs it again.
      </p>
      <CheckFields form={form} onForm={setForm} />
      <Failure text={failure} />
    </Modal>
  );
}
