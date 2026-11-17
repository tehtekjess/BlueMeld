import type { ReactElement } from "react";
import { ApprovalFields, approvalProblemId, useApproval } from "@shared/actions/ApprovalFields";
import type { ActionRequest } from "@shared/types";
import { Button } from "@shared/ui/Button";
import { Modal } from "@shared/ui/Modal";
import { targetName } from "./ArTarget";
import { DecidedNotice } from "./DecidedNotice";

interface ApproveDialogProps {
  a: ActionRequest;
  onClose: () => void;
  /** Called after the approval is recorded. */
  onDone: () => void;
}

/** Approve an action request as requested or with a narrower scope, with a note for the executor, on Management's
 * own authority or the customer's (which an action may need). */
export function ApproveDialog({ a, onClose, onDone }: ApproveDialogProps): ReactElement {
  const approving = useApproval(a, true, () => {
    onDone();
    onClose();
  });
  return (
    <Modal
      title={`Approve: ${a.action_type?.label || "action"} on ${targetName(a)}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            busy={approving.busy}
            disabled={!!approving.problem}
            aria-describedby={approving.problem ? approvalProblemId(a) : undefined}
            onClick={approving.submit}
          >
            {approving.draft.narrow ? "Approve narrower scope" : "Approve as requested"}
          </Button>
        </>
      }
    >
      <DecidedNotice a={a} />
      <ApprovalFields a={a} approving={approving} delegatedLabel="My own authority" delegatedIsOwn />
    </Modal>
  );
}
