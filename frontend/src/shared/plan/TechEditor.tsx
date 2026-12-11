// A technical question open for editing in its place on an investigation plan's grid (SPEC 2.21): its words, why it is
// asked, its TTPs, and its sources with their queries or actions. What came of a query is recorded from its cell.
import { useMemo, useState, type Dispatch, type ReactElement } from "react";
import { Plus, Trash2 } from "lucide-react";
import type { TechQuestion } from "../types";
import { AutoTextarea } from "../ui/AutoTextarea";
import { Button } from "../ui/Button";
import { Confirm } from "../ui/Confirm";
import { Field } from "../ui/Field";
import { SourceEditor } from "./SourceEditor";
import type { TechDraft, TechEdit } from "./techDraft";
import { MeanwhileNote } from "./MeanwhileNote";
import { hasMany, stepsOf } from "./techState";
import { formKeys, useTechWork, type OpenPart } from "./techWork";
import { useTechForm, type TechForm } from "./useTechForm";

export interface TechEditorProps {
  open: OpenPart;
  /** The technical question as it is stored; undefined once somebody has removed it. */
  now: TechQuestion | undefined;
  /** Its place on the plan, from 1. */
  n: number;
}

export function TechEditor({ open, now, n }: TechEditorProps): ReactElement {
  const { cancel } = useTechWork();
  const form = useTechForm(open, now);
  const { draft, edit } = form;
  const stored = now ?? open.row;
  const results = useMemo(() => new Map(stepsOf(stored).map((k) => [k.id, k])), [stored]);
  return (
    <li
      className="plan-tech-row editing"
      id={open.row.id}
      data-keeps-focus={open.row.id}
      aria-label={`Editing technical question ${n}`}
      onKeyDown={formKeys(() => void form.save(), cancel)}
    >
      <div className="plan-tech-editor">
        <MeanwhileNote meanwhile={form.meanwhile} onBringIn={form.bringIn} />
        <Words draft={draft} edit={edit} n={n} focus={open.addSource !== true} />
        {draft.sources.map((s, i) => (
          <SourceEditor key={s.key} s={s} n={i + 1} edit={edit} results={results} folds={hasMany(open.row)} />
        ))}
        <Button
          size="sm"
          variant="ghost"
          icon={<Plus size={14} />}
          className="plan-ed-add"
          onClick={() => edit({ do: "add source" })}
        >
          Add a source
        </Button>
        <Foot form={form} stored={now !== undefined} words={open.row.text} />
      </div>
    </li>
  );
}

interface WordsProps {
  draft: TechDraft;
  edit: Dispatch<TechEdit>;
  n: number;
  /** The cursor starts here. */
  focus: boolean;
}

/** The technical question, why it is asked, and its TTPs. */
function Words({ draft, edit, n, focus }: WordsProps): ReactElement {
  return (
    <div className="plan-ed-words">
      <Field label={`Technical question ${n}`}>
        <AutoTextarea
          minRows={1}
          autoFocus={focus}
          value={draft.text}
          onChange={(e) => edit({ do: "words", set: { text: e.target.value } })}
        />
      </Field>
      <Field label="Why it is asked (optional)">
        <AutoTextarea
          minRows={1}
          value={draft.why}
          onChange={(e) => edit({ do: "words", set: { why: e.target.value } })}
        />
      </Field>
      <Field label="TTPs (optional)" hint="Technique IDs, such as T1059 or T1059.001, separated by commas.">
        <AutoTextarea
          className="mono"
          minRows={1}
          value={draft.ttps}
          spellCheck={false}
          onChange={(e) => edit({ do: "words", set: { ttps: e.target.value } })}
        />
      </Field>
    </div>
  );
}

interface FootProps {
  form: TechForm;
  /** It is still on the plan, so it can be removed. */
  stored: boolean;
  /** The technical question, as it was when it opened. */
  words: string;
}

/** Remove, how it is written without the mouse (or why it can't be saved), Cancel and Save. */
function Foot({ form, stored, words }: FootProps): ReactElement {
  const { saves, cancel } = useTechWork();
  const [removing, setRemoving] = useState(false);
  return (
    <div className="plan-ed-foot">
      {stored && saves && (
        <Button
          variant="ghost"
          className="plan-ed-remove"
          icon={<Trash2 size={14} />}
          onClick={() => setRemoving(true)}
        >
          Remove this technical question…
        </Button>
      )}
      <p className={form.problem ? "plan-tech-problem" : "plan-meta"} role="status">
        {saves
          ? (form.problem ?? "Ctrl+Enter saves, and Esc cancels. In Looking for, Enter starts another query.")
          : "The question is no longer on the plan, so this can't be saved."}
      </p>
      <div className="plan-row-actions">
        <Button onClick={cancel}>Cancel</Button>
        <Button variant="primary" busy={form.busy} disabled={!form.ready} onClick={() => void form.save()}>
          {stored ? "Save" : "Add it again"}
        </Button>
      </div>
      {removing && (
        <Confirm
          title="Remove this technical question?"
          body={
            <>
              <p className="plan-details-answer">{words}</p>
              <p className="plan-meta">
                Its sources, queries, results and answer go with it, for the whole team. It can't be taken back.
              </p>
            </>
          }
          confirmLabel="Remove for good"
          danger
          onConfirm={form.remove}
          onClose={() => setRemoving(false)}
        />
      )}
    </div>
  );
}
