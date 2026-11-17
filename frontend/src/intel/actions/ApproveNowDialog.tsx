import type { ReactElement } from "react";
import { ApprovalFields, approvalProblemId, useApproval } from "@shared/actions/ApprovalFields";
import { useLabels } from "@shared/auth";
import type { ActionRequest } from "@shared/types";
import { Button } from "@shared/ui/Button";
import { Modal } from "@shared/ui/Modal";

interface ApproveNowDialogProps {
  /** The request as the list has it now; it may have moved on since the dialog opened. */
  ar: ActionRequest;
  onClose: () => void;
  /** Called after the approval is recorded, before the dialog closes. */
  onDone: () => void;
}

/** The Intel lead approves an urgent request before endorsing it, on the incident commander's word given outside
 * BlueMeld (or the customer's), maybe with a narrower scope: it goes straight to its executor group. */
export function ApproveNowDialog({ ar, onClose, onDone }: ApproveNowDialogProps): ReactElement {
  const labels = useLabels();
  const approving = useApproval(ar, false, () => {
    onDone();
    onClose();
  });
  return (
    <Modal
      title="Approve the urgent request now"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            busy={approving.busy}
            disabled={!!approving.problem}
            aria-describedby={approving.problem ? approvalProblemId(ar) : undefined}
            onClick={approving.submit}
          >
            Approve now
          </Button>
        </>
      }
    >
      <p>
        <b>{ar.action_type?.label}</b> on <span className="mono">{ar.target_system?.label || ar.target}</span>
        <span className="badge badge-danger" style={{ marginLeft: 6 }}>
          urgent
        </span>
      </p>
      {ar.status !== "raised" && (
        <div className="callout callout-warn small" role="alert">
          This request is no longer waiting for endorsement: it is now {ar.status}. Approving it now will be refused.
        </div>
      )}
      <p className="muted small">
        It goes straight to {ar.executor_group}, without waiting for {labels.management}. Record whose word you are
        acting on; {labels.management} sees the approval at once.
      </p>
      <ApprovalFields
        a={ar}
        approving={approving}
        delegatedLabel={`${labels.management}'s instruction`}
        delegatedIsOwn={false}
      />
    </Modal>
  );
}
