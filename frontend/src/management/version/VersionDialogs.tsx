import type { ReactElement } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "@shared/api";
import { useLabels } from "@shared/auth";
import { toast, toastError } from "@shared/toast";
import type { VersionDetail } from "@shared/types";
import { Confirm } from "@shared/ui/Confirm";
import { mk } from "../data";
import { FeedbackDialog } from "../FeedbackDialog";
import { SuggestDialog } from "../SuggestDialog";
import { plainTitle } from "../titles";
import type { DecisionDialog } from "./DecisionPanel";

/** Every dialog the version page opens. */
export type VersionDialogKind = DecisionDialog | "suggest";

interface VersionDialogsProps {
  v: VersionDetail;
  dialog: VersionDialogKind | null;
  /** The investigation a suggestion goes to; null when none is shared with Management. */
  commentInv: string | null;
  onClose: () => void;
}

/** The open dialog, if any: accept, return with feedback, request an update, or suggest a change. */
export function VersionDialogs({ v, dialog, commentInv, onClose }: VersionDialogsProps): ReactElement | null {
  const labels = useLabels();
  const qc = useQueryClient();
  const intel = labels.intel_cell || "Intel cell";
  const refresh = (): void => void qc.invalidateQueries({ queryKey: mk.all });

  // errors propagate: the confirm dialog stays open and shows them
  const accept = async (): Promise<void> => {
    await api.post(`/management/versions/${v.id}/accept`);
    toast(`Accepted ${v.key} v${v.number}`);
    refresh();
  };
  // FeedbackDialog stays open on failure; the toast says why
  const sendFeedback =
    (action: "return" | "request-update", done: string) =>
    async (feedback: string, questions: string[]): Promise<void> => {
      try {
        await api.post(`/management/versions/${v.id}/${action}`, { feedback, questions });
        toast(done);
        refresh();
      } catch (e) {
        toastError(e);
        throw e;
      }
    };

  switch (dialog) {
    case "accept":
      return (
        <Confirm
          title={`Accept ${v.key}?`}
          body={
            <>
              <p>
                <b>{plainTitle(v)}</b>
              </p>
              <p className="muted" style={{ marginTop: 8 }}>
                The team and the {intel} are notified. You can still request an update later.
              </p>
            </>
          }
          confirmLabel="Accept"
          onConfirm={accept}
          onClose={onClose}
        />
      );
    case "return":
      return (
        <FeedbackDialog
          title={`Return ${v.key} to the team`}
          intro={`The report goes back to the team, who answer and resubmit through the ${intel}. The next forward creates version ${v.number + 1}.`}
          confirmLabel="Return"
          onSubmit={sendFeedback("return", "Returned to the team with your feedback")}
          onClose={onClose}
        />
      );
    case "update":
      return (
        <FeedbackDialog
          title="Request an update"
          intro={`Version ${v.number} stays accepted and readable. The team updates the report and the next forward creates version ${v.number + 1}.`}
          confirmLabel="Send request"
          onSubmit={sendFeedback("request-update", "Sent back to the team for more information")}
          onClose={onClose}
        />
      );
    case "suggest":
      return commentInv ? <SuggestDialog invId={commentInv} versionId={v.id} onClose={onClose} /> : null;
    case null:
      return null;
  }
}
