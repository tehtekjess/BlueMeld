import { useState, type ReactElement } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useLabels } from "@shared/auth";
import { toast, toastError } from "@shared/toast";
import { AutoTextarea } from "@shared/ui/AutoTextarea";
import { Button } from "@shared/ui/Button";
import { Field } from "@shared/ui/Field";
import { Modal } from "@shared/ui/Modal";
import { Tlp } from "@shared/ui/Tlp";
import type { ActorProfile } from "@shared/types";
import { ik } from "../keys";
import { publishBrief } from "./data";

interface PublishBriefModalProps {
  a: ActorProfile;
  /** The marking the brief is published at. */
  tlp: string;
  onClose: () => void;
  onDone: () => void;
}

/** Publish the saved brief as the next immutable version (Intel lead). */
export function PublishBriefModal({ a, tlp, onClose, onDone }: PublishBriefModalProps): ReactElement {
  const labels = useLabels();
  const qc = useQueryClient();
  const [note, setNote] = useState(a.brief_versions.length ? "" : "First brief.");
  const [share, setShare] = useState(false);
  const [busy, setBusy] = useState(false);
  const teams = (labels.workspaces || "teams").toLowerCase();
  const publish = async () => {
    setBusy(true);
    try {
      const v = await publishBrief(a.id, note, tlp, share);
      toast(`Brief v${v.number} published to ${labels.management}${share ? ` and the ${teams}` : ""}`);
      void qc.invalidateQueries({ queryKey: ik.actor(a.id) });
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
      title={`Publish the ${a.name} brief`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={busy} disabled={!note.trim()} onClick={publish}>
            Publish v{(a.brief_versions[0]?.number ?? 0) + 1}
          </Button>
        </>
      }
    >
      <p className="small">
        Publishing freezes the brief at <Tlp tlp={tlp} /> with the actor's versions at or below that marking.{" "}
        {labels.management} cleared for it is asked to acknowledge. Published briefs are immutable; publish again to
        update.
      </p>
      <label className="check">
        <input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} /> Share it with the {teams}{" "}
        too
      </label>
      <p className="muted small" style={{ marginTop: 0 }}>
        They read its text and the techniques it covers, never the reports or which {teams} they came from. Leave it off
        when the text names a {(labels.workspace || "team").toLowerCase()} or is for {labels.management} alone.
      </p>
      <Field label="Change note">
        <AutoTextarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          minRows={2}
          autoFocus
          placeholder="What is new in this brief"
        />
      </Field>
    </Modal>
  );
}
