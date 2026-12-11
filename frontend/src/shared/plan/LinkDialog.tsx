// The frame of the dialogs that link a team's questions and its investigations: what is linked, and a list to tick.
import type { ReactElement, ReactNode } from "react";
import { toast } from "../toast";
import { Button } from "../ui/Button";
import { Modal } from "../ui/Modal";
import { useSubmit } from "../ui/useSubmit";
import type { LinkChange, LinkPicks } from "./useLinkPicks";

export interface LinkDialogProps {
  title: string;
  /** What is being linked: the question's words, or the investigation's name. */
  about: string;
  picks: LinkPicks;
  onSave: (change: LinkChange) => Promise<unknown>;
  onClose: () => void;
  /** The list to tick, or what it is waiting for. */
  children: ReactNode;
}

/** Saving sends only what was changed; a refusal keeps the dialog open, with everything that was ticked. */
export function LinkDialog({ title, about, picks, onSave, onClose, children }: LinkDialogProps): ReactElement {
  const save = useSubmit(
    async () => {
      await onSave(picks.change);
      toast("Links saved");
      onClose();
    },
    { ready: picks.changed },
  );
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={save.busy} disabled={!picks.changed} onClick={() => void save.submit()}>
            Save
          </Button>
        </>
      }
    >
      <div className="checklist-form">
        <p className="plan-details-text">{about}</p>
        {children}
      </div>
    </Modal>
  );
}
