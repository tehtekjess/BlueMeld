import type { ReactElement } from "react";
import { Field } from "../ui/Field";
import type { QuestionOption } from "./links";
import type { QuestionChoice } from "./useQuestionChoice";

/** A question's words in the list, cut where a list of them would be too wide to read. */
const MAX_CHARS = 110;

function cut(text: string): string {
  return text.length > MAX_CHARS ? `${text.slice(0, MAX_CHARS).trimEnd()}…` : text;
}

/** The question on the team's plan that an investigation being started serves, if any. Nothing is offered while the
 * plan has none that is still to be answered. */
export function QuestionSelect({ choice, hint }: { choice: QuestionChoice; hint?: string }): ReactElement | null {
  const { options, chosen, choose } = choice;
  if (options?.length === 0) return null;
  return (
    <Field label="The question on the plan it serves (optional)" hint={hint}>
      <select className="select" value={chosen} disabled={!options} onChange={(e) => choose(e.target.value)}>
        <option value="">{noneWords(choice)}</option>
        {byHeading(options ?? []).map(([heading, questions]) => (
          <optgroup key={heading} label={heading}>
            {questions.map((q) => (
              <option key={q.id} value={q.id}>
                {cut(q.label)}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </Field>
  );
}

/** What it says while none is chosen. */
function noneWords({ options, failed }: QuestionChoice): string {
  if (failed) return "Could not load the questions";
  return options ? "None" : "Loading…";
}

function byHeading(options: readonly QuestionOption[]): [string, QuestionOption[]][] {
  const groups = new Map<string, QuestionOption[]>();
  for (const o of options) groups.set(o.group, [...(groups.get(o.group) ?? []), o]);
  return [...groups];
}
