import { useState, type ReactElement } from "react";
import { api } from "@shared/api";
import { toast, toastError } from "@shared/toast";
import type { ActionRequest } from "@shared/types";
import { AutoTextarea } from "@shared/ui/AutoTextarea";
import { Button } from "@shared/ui/Button";
import { Modal } from "@shared/ui/Modal";
import { targetName } from "./data";

export interface OutcomeDialogProps {
  t: ActionRequest;
  kind: "executed" | "failed";
  onClose: () => void;
  /** Called after the outcome is recorded, before the dialog closes. */
  onDone: () => void;
}

/** Record a task as executed (optional notes) or failed (what happened is required). */
export function OutcomeDialog({ t, kind, onClose, onDone }: OutcomeDialogProps): ReactElement {
  const [outcome, setOutcome] = useState("");
  const [busy, setBusy] = useState(false);
  const failed = kind === "failed";
  const submit = async (): Promise<void> => {
    setBusy(true);
    try {
      await api.post(`/gold/tasks/${t.id}/${kind}`, { outcome: outcome.trim() });
      toast(
        failed
          ? "Recorded as failed; the team and approvers are notified"
          : "Executed; the containment event is on the investigation",
      );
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
      title={`${failed ? "Failed" : "Executed"}: ${t.action_type?.label || "action"} on ${targetName(t)}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant={failed ? "danger" : "primary"}
            busy={busy}
            disabled={failed && !outcome.trim()}
            onClick={submit}
          >
            {failed ? "Record failure" : "Record execution"}
          </Button>
        </>
      }
    >
      <RecordedElsewhere t={t} />
      <div className="field">
        <label htmlFor="gd-outcome">{failed ? "What happened (required)" : "Outcome notes"}</label>
        <AutoTextarea
          id="gd-outcome"
          minRows={3}
          value={outcome}
          onChange={(e) => setOutcome(e.target.value)}
          placeholder={
            failed
              ? "Why it could not be done and what was tried"
              : "What was changed, where, and how you confirmed it (rule ID, ticket, verification)"
          }
        />
      </div>
      {!failed && (
        <div className="muted small">
          The time of execution is recorded now, and the investigation gets a containment event. {mapNote(t)}
        </div>
      )}
    </Modal>
  );
}

/** A range of addresses, by its prefix length: 10.4.1.0/24. */
const RANGE = /\/\d{1,3}$/;

/** What carrying the task out changes on the map: nothing, unless the action cuts its target off the network. */
function mapNote(t: ActionRequest): string {
  if (!t.action_type?.contains_target) return "The map shows no system as contained: this action cuts none off.";
  if (t.target_system) return `The map shows ${t.target_system.label} as contained.`;
  if (RANGE.test(t.target)) return `The map shows the systems known in ${t.target} as contained.`;
  return `The map shows ${t.target} as contained, if a system goes by that name.`;
}

/** The task is no longer to do (someone else in the group recorded it), so recording it again will be refused;
 * nothing while it is still to do. */
function RecordedElsewhere({ t }: { t: ActionRequest }): ReactElement | null {
  if (t.status === "approved") return null;
  return (
    <div className="callout callout-warn small" role="alert">
      This task is no longer to do: {t.executed_by_name || "someone in the group"} recorded it as {t.status}.
    </div>
  );
}
