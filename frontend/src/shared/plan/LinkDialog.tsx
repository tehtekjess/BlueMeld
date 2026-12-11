// The frame of the dialogs that link a team's questions and its investigations, or a result and the cards it cites: what
// is linked, and a list to tick.
import type { ReactElement, ReactNode } from "react";
import { toast } from "../toast";
import { Button } from "../ui/Button";
import { Modal } from "../ui/Modal";
import { useSubmit } from "../ui/useSubmit";
import type { LinkChange, LinkPicks } from "./useLinkPicks";

export interface LinkDialogProps {
  title: string;
  /** What is being linked: the question's words, or the investigation's name. */
  about: ReactNode;
  picks: LinkPicks;
  /** What the toast says once it is saved. */
  saved?: string;
  /** Why it can't be saved any more, when what it is about has changed meanwhile. */
  stopped?: string;
  onSave: (change: LinkChange) => Promise<unknown>;
  onClose: () => void;
  /** The list to tick, or what it is waiting for. */
  children: ReactNode;
}

/** Saving sends only what was changed; a refusal keeps the dialog open, with everything that was ticked. */
export function LinkDialog(props: LinkDialogProps): ReactElement {
  const { title, about, picks, saved = "Links saved", stopped, onSave, onClose, children } = props;
  const ready = picks.changed && stopped === undefined;
  const save = useSubmit(
    async () => {
      await onSave(picks.change);
      toast(saved);
      onClose();
    },
    { ready },
  );
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={save.busy} disabled={!ready} onClick={() => void save.submit()}>
            Save
          </Button>
        </>
      }
    >
      <div className="checklist-form">
        {typeof about === "string" ? <p className="plan-details-text">{about}</p> : about}
        {stopped !== undefined && (
          <p className="callout callout-warn" role="status">
            {stopped}
          </p>
        )}
        {children}
      </div>
    </Modal>
  );
}
