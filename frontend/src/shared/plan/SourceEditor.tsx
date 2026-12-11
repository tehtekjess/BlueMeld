// A source of a technical question that is open for editing (SPEC 2.21): its name, what is missing from it, and its
// queries or actions.
import { memo, type Dispatch, type ReactElement } from "react";
import { Plus, Trash2 } from "lucide-react";
import type { TechStep } from "../types";
import { AutoTextarea } from "../ui/AutoTextarea";
import { Button } from "../ui/Button";
import { Field } from "../ui/Field";
import type { SourceDraft, StepDraft, TechEdit } from "./techDraft";
import { outcomeLook } from "./techState";

/** A query grows to this many lines, then scrolls. */
const QUERY_ROWS = 10;

export interface SourceEditorProps {
  s: SourceDraft;
  /** Its place among the sources, from 1. */
  n: number;
  edit: Dispatch<TechEdit>;
  /** What came of the queries that are stored, by their ids. */
  results: ReadonlyMap<string, TechStep>;
}

/** Drawn again only when it changes, as each of the others is while one is typed in: a technical question may have
 * hundreds of queries. */
export const SourceEditor = memo(function SourceEditor({ s, n, edit, results }: SourceEditorProps): ReactElement {
  const name = s.name.trim() || `source ${n}`;
  return (
    <fieldset className="plan-ed-source">
      <legend className="sr-only">Source {n}</legend>
      <div className="plan-ed-source-head">
        <Field label="Source">
          <input
            className="input"
            value={s.name}
            placeholder="A log, a tool, a person"
            autoFocus={s.fresh}
            onChange={(e) => edit({ do: "source", source: s.key, set: { name: e.target.value } })}
          />
        </Field>
        <Field label="What is missing from it (optional)">
          <input
            className="input"
            value={s.gap}
            placeholder="No sensor on these hosts, kept for 7 days only"
            onChange={(e) => edit({ do: "source", source: s.key, set: { gap: e.target.value } })}
          />
        </Field>
        <Button
          size="sm"
          variant="ghost"
          icon={<Trash2 size={14} />}
          aria-label={`Remove ${name}`}
          onClick={() => edit({ do: "drop source", source: s.key })}
        >
          Remove
        </Button>
      </div>
      {s.steps.length > 0 && (
        <div className="plan-ed-steps-head" aria-hidden>
          <span>Query or action</span>
          <span>Looking for</span>
          <span>Result</span>
        </div>
      )}
      {s.steps.map((k, i) => (
        <StepEditor
          key={k.key}
          k={k}
          source={s.key}
          where={`${i + 1} on ${name}`}
          edit={edit}
          result={results.get(k.key)}
        />
      ))}
      <Button
        size="sm"
        variant="ghost"
        icon={<Plus size={14} />}
        className="plan-ed-add"
        aria-label={`Add a query or action on ${name}`}
        onClick={() => edit({ do: "add step", source: s.key })}
      >
        Add a query or action
      </Button>
    </fieldset>
  );
});

interface StepEditorProps {
  k: StepDraft;
  /** The key of its source. */
  source: string;
  /** Which it is, for its boxes' names: "2 on EDR". */
  where: string;
  edit: Dispatch<TechEdit>;
  /** It as it is stored, with what came of it; undefined for a new one. */
  result: TechStep | undefined;
}

/** A query or an action, what it looks for, and what came of it, which goes when it is removed. Enter in what it looks
 * for starts another on the same source. */
const StepEditor = memo(function StepEditor({ k, source, where, edit, result }: StepEditorProps): ReactElement {
  const look = result && outcomeLook(result.outcome);
  return (
    <div className="plan-ed-step">
      <AutoTextarea
        className="mono"
        minRows={1}
        maxRows={QUERY_ROWS}
        value={k.what}
        placeholder="Query or action"
        aria-label={`Query or action ${where}`}
        spellCheck={false}
        autoFocus={k.fresh}
        onChange={(e) => edit({ do: "step", source, step: k.key, set: { what: e.target.value } })}
      />
      <AutoTextarea
        minRows={1}
        maxRows={QUERY_ROWS}
        value={k.looking_for}
        placeholder="Looking for"
        aria-label={`Looking for ${where}`}
        onChange={(e) => edit({ do: "step", source, step: k.key, set: { looking_for: e.target.value } })}
        onKeyDown={(e) => {
          const plain = !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.repeat && !e.nativeEvent.isComposing;
          if (e.key !== "Enter" || !plain) return;
          e.preventDefault();
          if (k.what.trim() !== "") edit({ do: "add step", source });
        }}
      />
      <div className="plan-ed-result">{look && <span className={look.badge}>{look.label}</span>}</div>
      <Button
        size="sm"
        variant="ghost"
        icon={<Trash2 size={14} />}
        aria-label={`Remove query or action ${where}`}
        title="Remove this query or action"
        onClick={() => edit({ do: "drop step", source, step: k.key })}
      />
    </div>
  );
});
