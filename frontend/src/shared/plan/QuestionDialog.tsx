import type { ReactElement } from "react";
import type { PlanLevel } from "../types";
import { AutoTextarea } from "../ui/AutoTextarea";
import { Button } from "../ui/Button";
import { Field } from "../ui/Field";
import { FilterChecklist } from "../ui/FilterChecklist";
import { Modal } from "../ui/Modal";
import { QueryState } from "../ui/QueryState";
import { Seg } from "../ui/Seg";
import { FootNote } from "./FootNote";
import { LEVELS, levelLabel } from "./questions";
import type { FormMode } from "./suggestForm";
import { useQuestionForm, type QuestionForm, type QuestionFormOptions } from "./useQuestionForm";

/** The text box grows to this many lines, then scrolls, so the dialog's buttons stay in view. */
const MAX_ROWS = 8;

const WORDS: Readonly<Record<FormMode, { title: string; button: string }>> = {
  add: { title: "Add a question", button: "Add" },
  suggest: { title: "Suggest a question", button: "Send for approval" },
  edit: { title: "Edit the question", button: "Save" },
  change: { title: "Suggest a change to the question", button: "Send for approval" },
  rewrite: { title: "Edit your suggestion", button: "Send for approval" },
};

/** Adding a question, or changing one: what the team needs to find out, the hypothesis or the requirement it sits
 * under, and for a new one its priority. */
export function QuestionDialog(props: QuestionFormOptions): ReactElement {
  const { onClose } = props;
  const form = useQuestionForm(props);
  const words = WORDS[form.mode];
  return (
    <Modal
      title={words.title}
      onClose={onClose}
      footer={
        <>
          <FootNote form={form} />
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={form.busy} disabled={!form.ready} onClick={() => void form.submit()}>
            {words.button}
          </Button>
        </>
      }
    >
      {props.tests && <Tests text={props.tests.text} />}
      <QuestionFields form={form} isNew={props.editing === undefined} />
    </Modal>
  );
}

/** What a question made from an assumption tests, as it says now. */
function Tests({ text }: { text: string }): ReactElement {
  return (
    <p className="plan-tests" title={text}>
      <span className="plan-q-label">It tests the assumption:</span> {text}
    </p>
  );
}

function QuestionFields({ form, isNew }: { form: QuestionForm; isNew: boolean }): ReactElement {
  const { draft, set, requirements } = form;
  return (
    <div className="checklist-form">
      <Field label="What the team needs to find out" hint="Ask something the team can find out by looking.">
        <AutoTextarea
          minRows={2}
          maxRows={MAX_ROWS}
          value={draft.text}
          onChange={(e) => set({ text: e.target.value })}
        />
      </Field>
      {isNew && (
        <Field label="Priority">
          <div>
            <Seg<PlanLevel>
              value={draft.level}
              onChange={(level) => set({ level })}
              options={LEVELS.map((l) => ({ value: l, label: levelLabel(l) }))}
            />
          </div>
        </Field>
      )}
      <FilterChecklist
        one
        legend="The hypothesis it tests, or the requirement it would help answer"
        items={form.places}
        chosen={new Set(draft.under ? [draft.under.id] : [])}
        onChange={(chosen) => chosen.forEach(form.choose)}
        find="Find a hypothesis or a requirement"
        none="There is nothing to put it under yet: add a hypothesis or a requirement first."
      />
      <QueryState query={requirements} errorTitle="Could not load the requirements" />
    </div>
  );
}
