import { useId, useState, type ReactElement } from "react";
import { plural } from "../format";
import { toast } from "../toast";
import type { HypothesisVerdict, PlanHypothesis, PlanList } from "../types";
import { AutoTextarea } from "../ui/AutoTextarea";
import { Button } from "../ui/Button";
import { Confirm } from "../ui/Confirm";
import { Field } from "../ui/Field";
import { FilterChecklist } from "../ui/FilterChecklist";
import { Modal } from "../ui/Modal";
import { QueryState } from "../ui/QueryState";
import { Seg } from "../ui/Seg";
import { FootNote } from "./FootNote";
import { tacticGroups, type TacticGroup } from "./hypotheses";
import type { HypothesisChanges } from "./listData";
import { underHypothesis } from "./questions";
import type { FormMode } from "./suggestForm";
import { useHypothesisForm, type HypothesisForm, type HypothesisFormOptions } from "./useHypothesisForm";
import { VERDICTS, verdictLabel } from "./verdicts";

/** The text boxes grow to this many lines, then scroll, so the dialog's buttons stay in view. */
const MAX_ROWS = 8;

const WORDS: Readonly<Record<FormMode, { title: string; button: string }>> = {
  add: { title: "Add a hypothesis", button: "Add" },
  suggest: { title: "Suggest a hypothesis", button: "Send for approval" },
  edit: { title: "Edit the hypothesis", button: "Save" },
  change: { title: "Suggest a change to the hypothesis", button: "Send for approval" },
  rewrite: { title: "Edit your suggestion", button: "Send for approval" },
};

/** Adding a hypothesis, or changing one: what the team thinks the actor did, under which tactic, why it thinks so,
 * and the requirements it would help answer. Someone who decides also says what testing has shown, and takes one off
 * the plan, once no question sits under it: the confirmation takes the form's place, and what was written is still
 * there when it is cancelled. */
export function HypothesisDialog(props: HypothesisFormOptions): ReactElement {
  const { list, onClose } = props;
  const form = useHypothesisForm(props);
  const [removing, setRemoving] = useState(false);
  const words = WORDS[form.mode];
  const under = underHypothesis(list.questions, form.now?.id ?? "");
  if (removing && form.now)
    return (
      <RemoveHypothesis
        h={form.now}
        waiting={under.waiting}
        changes={form.changes}
        onRemoved={onClose}
        onClose={() => setRemoving(false)}
      />
    );
  return (
    <Modal
      title={words.title}
      onClose={onClose}
      footer={
        <>
          {form.mode === "edit" ? (
            <RemoveFoot form={form} questions={under.current} onRemove={() => setRemoving(true)} />
          ) : (
            <FootNote form={form} />
          )}
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={form.busy} disabled={!form.ready} onClick={() => void form.submit()}>
            {words.button}
          </Button>
        </>
      }
    >
      <HypothesisFields form={form} list={list} />
    </Modal>
  );
}

/** Remove from the plan…; while questions on the plan sit under it, disabled, with what to do first. */
function RemoveFoot({ form, questions, onRemove }: { form: HypothesisForm; questions: number; onRemove: () => void }) {
  const whyId = useId();
  if (questions === 0)
    return (
      <>
        <Button variant="ghost" onClick={onRemove}>
          Remove from the plan…
        </Button>
        <FootNote form={form} />
      </>
    );
  return (
    <>
      <Button variant="ghost" aria-disabled aria-describedby={whyId}>
        Remove from the plan…
      </Button>
      <span className="plan-meta grow" id={whyId}>
        To remove it, move or remove its {plural(questions, "question")} first.
      </span>
    </>
  );
}

function HypothesisFields({ form, list }: { form: HypothesisForm; list: PlanList }): ReactElement {
  const { draft, set } = form;
  return (
    <div className="checklist-form">
      <Field label="What you think the actor did" hint="Write it as a statement the team can test.">
        <AutoTextarea
          minRows={2}
          maxRows={MAX_ROWS}
          value={draft.text}
          onChange={(e) => set({ text: e.target.value })}
        />
      </Field>
      <div className="plan-hyp-fields">
        <Field label="Tactic">
          <select className="select" value={draft.tactic} onChange={(e) => set({ tactic: e.target.value })}>
            {draft.tactic === "" && <option value="">Choose a tactic</option>}
            {tacticGroups(list).map((g) => (
              <option key={g.id} value={g.id}>
                {tacticOption(g)}
              </option>
            ))}
          </select>
        </Field>
        {form.mode === "edit" && (
          <Field label="What testing has shown">
            <Seg<HypothesisVerdict>
              value={draft.verdict}
              onChange={(verdict) => set({ verdict })}
              options={VERDICTS.map((v) => ({ value: v, label: verdictLabel(v) }))}
            />
          </Field>
        )}
      </div>
      <Field label="Why you think so (optional)">
        <AutoTextarea minRows={2} maxRows={MAX_ROWS} value={draft.why} onChange={(e) => set({ why: e.target.value })} />
      </Field>
      <RequirementsField form={form} />
    </div>
  );
}

/** "Initial access: how the actor got in". */
function tacticOption(g: TacticGroup): string {
  if (g.gloss === undefined) return g.name;
  return `${g.name}: ${g.gloss.charAt(0).toLowerCase()}${g.gloss.slice(1)}`;
}

const REQUIREMENTS_LEGEND = "The requirements it would help answer";

/** The incident's requirements to tick; when they can't be loaded, why, with Try again. */
function RequirementsField({ form }: { form: HypothesisForm }): ReactElement {
  const d = form.requirements.data;
  if (!d)
    return (
      <Field label={REQUIREMENTS_LEGEND}>
        <QueryState query={form.requirements} errorTitle="Could not load the requirements" />
      </Field>
    );
  return (
    <FilterChecklist
      legend={REQUIREMENTS_LEGEND}
      items={d.requirements.map((r, i) => ({ id: r.id, label: `${i + 1}. ${r.text}` }))}
      chosen={new Set(form.draft.requirement_ids)}
      onChange={(ids) => form.set({ requirement_ids: [...ids] })}
      find="Find a requirement"
      none="There are no requirements yet."
    />
  );
}

interface RemoveHypothesisProps {
  h: PlanHypothesis;
  /** How many suggestions would put a question under it: they are declined with it. */
  waiting: number;
  changes: HypothesisChanges;
  onRemoved: () => void;
  onClose: () => void;
}

/** Asks before a hypothesis comes off the plan, saying that it does for everyone. */
function RemoveHypothesis({ h, waiting, changes, onRemoved, onClose }: RemoveHypothesisProps): ReactElement {
  return (
    <Confirm
      title="Remove this hypothesis?"
      body={
        <>
          <p className="plan-details-answer">{h.text}</p>
          <p className="plan-meta">
            {["It is removed from the plan for the whole team.", ...declinedWith(h, waiting)].join(" ")}
          </p>
        </>
      }
      confirmLabel="Remove"
      danger
      onConfirm={async () => {
        await changes.remove(h.id);
        toast("Hypothesis removed");
        onRemoved();
      }}
      onClose={onClose}
    />
  );
}

/** What is declined when a hypothesis is removed: the change that waits on it, and the questions suggested under it. */
function declinedWith(h: PlanHypothesis, waiting: number): string[] {
  const said: string[] = [];
  if (h.change) said.push(`${h.change.by.name ?? "Someone"}'s change to it, waiting for approval, is declined.`);
  if (waiting === 1) said.push("The question suggested under it is declined.");
  if (waiting > 1) said.push(`The ${waiting} questions suggested under it are declined.`);
  return said;
}
