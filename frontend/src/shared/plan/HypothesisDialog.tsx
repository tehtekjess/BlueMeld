import { useState, type ReactElement } from "react";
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
import { useDecider } from "./bits";
import { tacticGroups, type TacticGroup } from "./hypotheses";
import type { HypothesisChanges } from "./listData";
import {
  useHypothesisForm,
  type HypothesisForm,
  type HypothesisFormOptions,
  type HypothesisMode,
} from "./useHypothesisForm";
import { VERDICTS, verdictLabel } from "./verdicts";

/** The text boxes grow to this many lines, then scroll, so the dialog's buttons stay in view. */
const MAX_ROWS = 8;

const WORDS: Readonly<Record<HypothesisMode, { title: string; button: string }>> = {
  add: { title: "Add a hypothesis", button: "Add" },
  suggest: { title: "Suggest a hypothesis", button: "Send for approval" },
  edit: { title: "Edit the hypothesis", button: "Save" },
  change: { title: "Suggest a change to the hypothesis", button: "Send for approval" },
  rewrite: { title: "Edit your suggestion", button: "Send for approval" },
};

/** Adding a hypothesis, or changing one: what the team thinks the actor did, under which tactic, why it thinks so,
 * and the requirements it would help answer. Someone who decides also says what testing has shown, and takes one off
 * the plan: the confirmation takes the form's place, and what was written is still there when it is cancelled. */
export function HypothesisDialog(props: HypothesisFormOptions): ReactElement {
  const { list, onClose } = props;
  const form = useHypothesisForm(props);
  const [removing, setRemoving] = useState(false);
  const words = WORDS[form.mode];
  if (removing && form.now)
    return (
      <RemoveHypothesis h={form.now} changes={form.changes} onRemoved={onClose} onClose={() => setRemoving(false)} />
    );
  return (
    <Modal
      title={words.title}
      onClose={onClose}
      footer={
        <>
          {form.mode === "edit" && (
            <Button variant="ghost" onClick={() => setRemoving(true)}>
              Remove from the plan…
            </Button>
          )}
          <FootNote form={form} />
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

/** What sending it does, for someone whose hypotheses are approved by others; and why it can't be sent when it only
 * says again what the plan says. */
function FootNote({ form }: { form: HypothesisForm }): ReactElement {
  const decider = useDecider();
  return <span className="plan-meta grow">{footNote(form, decider)}</span>;
}

function footNote({ mode, replaces, unchanged }: HypothesisForm, decider: string): string {
  if (unchanged && replaces) return "The plan says this already. Withdraw your change to take it back.";
  if (mode === "add" || mode === "edit") return "";
  if (replaces) return `It replaces your change that is waiting. ${decider} approves it.`;
  if (mode === "rewrite") return `It replaces your suggestion. ${decider} approves it.`;
  return `${decider} approves it before it ${mode === "suggest" ? "joins" : "changes"} the plan.`;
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
  changes: HypothesisChanges;
  onRemoved: () => void;
  onClose: () => void;
}

/** Asks before a hypothesis comes off the plan, saying that it does for everyone. */
function RemoveHypothesis({ h, changes, onRemoved, onClose }: RemoveHypothesisProps): ReactElement {
  return (
    <Confirm
      title="Remove this hypothesis?"
      body={
        <>
          <p className="plan-details-answer">{h.text}</p>
          <p className="plan-meta">
            It is removed from the plan for the whole team.
            {h.change && ` ${h.change.by.name ?? "Someone"}'s change to it, waiting for approval, is declined.`}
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
