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
  /** Suggest one for Management to approve, rather than add it (anyone but Management). */
  suggesting?: boolean;
  /** The requirements already on the list, whose starters are not offered again. */
  existing: readonly { text: string }[];
  onSave: (r: RequirementText) => Promise<unknown>;
  onClose: () => void;
}

/** The dialog's title, its button and what it says once saved: adding, suggesting or editing. */
function wordsFor(editing: boolean, suggesting: boolean): { title: string; button: string; done: string } {
  if (editing) return { title: "Edit the requirement", button: "Save", done: "Requirement saved" };
  if (suggesting)
    return { title: "Suggest a requirement", button: "Send for approval", done: "Requirement sent for approval" };
  return { title: "Add a requirement", button: "Add", done: "Requirement added" };
}

/** Add or suggest a requirement, starting from a common one or from scratch, or edit one: what needs to be known, and
 * why. */
export function RequirementDialog({
  editing,
  suggesting = false,
  existing,
  onSave,
  onClose,
}: RequirementDialogProps): ReactElement {
  const labels = useLabels();
  const [text, setText] = useState(editing?.text ?? "");
  const [why, setWhy] = useState(editing?.why ?? "");
  const [busy, setBusy] = useState(false);
  const asked = new Set(existing.map((r) => r.text.trim().toLowerCase()));
  const starters = editing ? [] : STARTERS.filter((s) => !asked.has(s.text.toLowerCase()));
  const words = wordsFor(!!editing, suggesting);
  const save = async (): Promise<void> => {
    setBusy(true);
    try {
      await onSave({ text: text.trim(), why: why.trim() });
      toast(words.done);
      onClose();
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={words.title}
      onClose={onClose}
      footer={
        <>
          {suggesting && (
            <span className="small muted grow">
              {labels.management || "Management"} approves it before it joins the list.
            </span>
          )}
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={busy} disabled={!text.trim()} onClick={save}>
            {words.button}
          </Button>
        </>
      }
    >
      <Starters
        starters={starters}
        onPick={(s) => {
          setText(s.text);
          setWhy(s.why);
        }}
      />
      <Field label="What needs to be known" htmlFor="req-text">
        <AutoTextarea
          id="req-text"
          minRows={2}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="One question the incident's decisions hang on"
        />
      </Field>
      <Field label="Why it matters (optional)" hint="The decision it informs." htmlFor="req-why">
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

/** The common requirements to start from, as buttons; nothing when every one is already asked. */
function Starters({
  starters,
  onPick,
}: {
  starters: readonly RequirementText[];
  onPick: (s: RequirementText) => void;
}): ReactElement | null {
  const labels = useLabels();
  if (!starters.length) return null;
  return (
    <div className="req-starters">
      <div className="small muted">Start from one {labels.management || "Management"} often needs answered:</div>
      <div className="row-wrap" style={{ gap: 6 }}>
        {starters.map((s) => (
          <Button key={s.text} size="sm" onClick={() => onPick(s)}>
            {s.text}
          </Button>
        ))}
      </div>
    </div>
  );
}
