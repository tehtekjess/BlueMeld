import { useState, type ReactElement, type ReactNode } from "react";
import { toast } from "../toast";
import type { PlanQuestion } from "../types";
import { AutoTextarea } from "../ui/AutoTextarea";
import { Button } from "../ui/Button";
import { Field } from "../ui/Field";
import { Modal } from "../ui/Modal";
import { useSubmit } from "../ui/useSubmit";
import { byWhen } from "./bits";

/** The text box grows to this many lines, then scrolls, so the dialog's buttons stay in view. */
const MAX_ROWS = 10;
const MIN_ROWS = 3;

export interface QuestionTextDialogProps {
  title: string;
  q: PlanQuestion;
  /** What is said of the question, over the box. */
  children?: ReactNode;
  /** The box, and what it opens with. */
  label: string;
  start?: string;
  /** Why what is written can't be sent; none when it can. */
  refuses?: (text: string) => string | undefined;
  button: string;
  onSave: (text: string) => Promise<unknown>;
  /** What the toast says once it is saved. */
  done: string;
  onClose: () => void;
}

/** A dialog that writes something about a question: its answer, or why it is not actually answered. What is written
 * stays when it is refused. */
export function QuestionTextDialog(props: QuestionTextDialogProps): ReactElement {
  const { title, q, children, label, start = "", refuses, button, onSave, done, onClose } = props;
  const [text, setText] = useState(start);
  const refused = refuses?.(text.trim());
  const ready = text.trim() !== "" && refused === undefined;
  const save = useSubmit(
    async () => {
      await onSave(text.trim());
      toast(done);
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
          <span className="plan-meta grow">{refused}</span>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={save.busy} disabled={!ready} onClick={() => void save.submit()}>
            {button}
          </Button>
        </>
      }
    >
      <p className="plan-details-text">{q.text}</p>
      {children}
      <Field label={label}>
        <AutoTextarea minRows={MIN_ROWS} maxRows={MAX_ROWS} value={text} onChange={(e) => setText(e.target.value)} />
      </Field>
    </Modal>
  );
}

/** Something said of the question, with who said it and when. */
export function Said({ title, said }: { title: string; said: NonNullable<PlanQuestion["answer"]> }): ReactElement {
  return (
    <section className="plan-details-part">
      <h3 className="plan-sub">{title}</h3>
      <p className="plan-details-answer">{said.text}</p>
      <p className="plan-meta">{byWhen(said.by, said.at)}</p>
    </section>
  );
}
