import { useState, type ReactElement } from "react";
import { useLabels } from "@shared/auth";
import { toast, toastError } from "@shared/toast";
import type { Requirement } from "@shared/types";
import { AutoTextarea } from "@shared/ui/AutoTextarea";
import { Button } from "@shared/ui/Button";
import { Field } from "@shared/ui/Field";
import { Modal } from "@shared/ui/Modal";
import type { RequirementText } from "./data";
import { STARTERS } from "./words";

interface RequirementDialogProps {
  /** The requirement to edit; none to add one. */
  editing?: Requirement;
  /** The requirements already on the list, whose starters are not offered again. */
  existing: readonly Requirement[];
  onSave: (r: RequirementText) => Promise<unknown>;
  onClose: () => void;
}

/** Add a requirement, starting from a common one or from scratch, or edit one: what needs to be known, and why. */
export function RequirementDialog({ editing, existing, onSave, onClose }: RequirementDialogProps): ReactElement {
  const labels = useLabels();
  const [text, setText] = useState(editing?.text ?? "");
  const [why, setWhy] = useState(editing?.why ?? "");
  const [busy, setBusy] = useState(false);
  const asked = new Set(existing.map((r) => r.text.trim().toLowerCase()));
  const starters = editing ? [] : STARTERS.filter((s) => !asked.has(s.text.toLowerCase()));
  const save = async (): Promise<void> => {
    setBusy(true);
    try {
      await onSave({ text: text.trim(), why: why.trim() });
      toast(editing ? "Requirement saved" : "Requirement added");
      onClose();
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={editing ? "Edit the requirement" : "Add a requirement"}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={busy} disabled={!text.trim()} onClick={save}>
            {editing ? "Save" : "Add"}
          </Button>
        </>
      }
    >
      {starters.length > 0 && (
        <div className="req-starters">
          <div className="small muted">Start from one {labels.management || "Management"} often needs answered:</div>
          <div className="row-wrap" style={{ gap: 6 }}>
            {starters.map((s) => (
              <Button
                key={s.text}
                size="sm"
                onClick={() => {
                  setText(s.text);
                  setWhy(s.why);
                }}
              >
                {s.text}
              </Button>
            ))}
          </div>
        </div>
      )}
      <Field label="What needs to be known" htmlFor="req-text">
        <AutoTextarea
          id="req-text"
          minRows={2}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="One question the incident's decisions hang on"
        />
      </Field>
      <Field label="Why it matters" hint="The decision it informs. The teams don't see this." htmlFor="req-why">
        <AutoTextarea
          id="req-why"
          minRows={2}
          value={why}
          onChange={(e) => setWhy(e.target.value)}
          placeholder="Whether to notify the regulator"
        />
      </Field>
    </Modal>
  );
}
