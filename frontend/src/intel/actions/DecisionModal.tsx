import { useState, type ReactElement } from "react";
import { api } from "@shared/api";
import { useLabels } from "@shared/auth";
import { toast, toastError } from "@shared/toast";
import { AutoTextarea } from "@shared/ui/AutoTextarea";
import { Button } from "@shared/ui/Button";
import { Field } from "@shared/ui/Field";
import { Modal } from "@shared/ui/Modal";
import type { ActionRequest, Labels } from "@shared/types";

/** The Intel cell's three answers to a raised request; each is also its API path. */
export type DecisionKind = "endorse" | "return" | "decline";

/** A decision being made on one request. */
export interface Decision {
  ar: ActionRequest;
  kind: DecisionKind;
}

interface DecisionText {
  title: string;
  submit: string;
  variant: "primary" | "danger";
  help: (labels: Labels) => string;
  done: (labels: Labels) => string;
}

const DECISION: Readonly<Record<DecisionKind, DecisionText>> = {
  endorse: {
    title: "Endorse the request",
    submit: "Endorse",
    variant: "primary",
    help: (labels) =>
      `Endorsement is a vetting step, not an approval: the request goes to ${labels.management} with your note and the evidence.`,
    done: (labels) => `Endorsed; ${labels.management} has it`,
  },
  return: {
    title: "Return for more evidence",
    submit: "Return",
    variant: "primary",
    help: () => "The team sees your note on the board and can resubmit with more evidence.",
    done: () => "Returned to the team",
  },
  decline: {
    title: "Decline the request",
    submit: "Decline",
    variant: "danger",
    help: () => "The request stops here; the team sees your note on the board.",
    done: () => "Declined",
  },
};

interface DecisionModalProps {
  d: Decision;
  onClose: () => void;
  /** Called after the decision is recorded, before the dialog closes. */
  onDone: () => void;
}

/** Endorse, return or decline an action request, with a note (required to return). */
export function DecisionModal({ d, onClose, onDone }: DecisionModalProps): ReactElement {
  const labels = useLabels();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const needNote = d.kind === "return";
  const text = DECISION[d.kind];
  const decide = async () => {
    setBusy(true);
    try {
      await api.post(`/action-requests/${d.ar.id}/${d.kind}`, { note });
      toast(text.done(labels));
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
      title={text.title}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant={text.variant} busy={busy} disabled={needNote && !note.trim()} onClick={decide}>
            {text.submit}
          </Button>
        </>
      }
    >
      <p>
        <b>{d.ar.action_type?.label}</b> on <span className="mono">{d.ar.target_system?.label || d.ar.target}</span>
        {d.ar.target_system?.role && (
          <span className="muted">
            {" "}
            ({d.ar.target_system.role}, {d.ar.target_system.band} space)
          </span>
        )}
        {d.ar.urgency === "urgent" && (
          <span className="badge badge-danger" style={{ marginLeft: 6 }}>
            urgent
          </span>
        )}
      </p>
      <p className="muted small">{text.help(labels)}</p>
      <Field label={needNote ? "What evidence is missing? (required)" : "Note (optional)"}>
        <AutoTextarea value={note} onChange={(e) => setNote(e.target.value)} minRows={3} autoFocus />
      </Field>
    </Modal>
  );
}
