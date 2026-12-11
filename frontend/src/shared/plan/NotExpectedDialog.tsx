import { useState, type ReactElement } from "react";
import { toast } from "../toast";
import { AutoTextarea } from "../ui/AutoTextarea";
import { Button } from "../ui/Button";
import { Field } from "../ui/Field";
import { Modal } from "../ui/Modal";
import { useSubmit } from "../ui/useSubmit";
import type { TacticGroup } from "./hypotheses";
import { useTacticChanges, type PlanSource } from "./listData";

const MIN_ROWS = 2;
/** The text box grows to this many lines, then scrolls, so the dialog's buttons stay in view. */
const MAX_ROWS = 8;

export interface NotExpectedDialogProps {
  /** The tactic, as the plan has it now. */
  g: TacticGroup;
  source: PlanSource;
  onClose: () => void;
}

/** Saying that the team expects to find nothing under a tactic, and why; or changing why. What is written stays when
 * it is refused. */
export function NotExpectedDialog({ g, source, onClose }: NotExpectedDialogProps): ReactElement {
  const changes = useTacticChanges(source.planKey, source.team.id);
  const [was] = useState(g.notExpected?.reason ?? "");
  const [reason, setReason] = useState(was);
  const ready = reason.trim() !== "" && reason.trim() !== was;
  const save = useSubmit(
    async () => {
      await changes.notExpected(g.id, reason.trim());
      toast(was ? "Reason saved" : `${g.name} marked as not expected`);
      onClose();
    },
    { ready },
  );
  return (
    <Modal
      title={was ? `Why ${g.name} is not expected` : `Mark ${g.name} as not expected`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={save.busy} disabled={!ready} onClick={() => void save.submit()}>
            {was ? "Save the reason" : "Mark as not expected"}
          </Button>
        </>
      }
    >
      <Field label="Why the team expects nothing here" hint="Everyone who reads the plan sees this, with your name.">
        <AutoTextarea
          minRows={MIN_ROWS}
          maxRows={MAX_ROWS}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </Field>
    </Modal>
  );
}
