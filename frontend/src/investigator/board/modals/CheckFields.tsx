// Log a check's fields: what was checked, where (the search sources, as Add findings offers them) and in which
// data source, the search and its time span, and what came of it (with why it couldn't be run).
import type { ReactElement } from "react";
import { OUTCOME_LABEL, REASON_LABEL } from "@shared/board/checks";
import type { CheckOutcome, CheckReason } from "@shared/types";
import { Field } from "@shared/ui/Field";
import { Seg } from "@shared/ui/Seg";
import { DataSourceField } from "../forms/DataSourceField";
import { SourceField } from "../forms/SourceField";
import { SpanField } from "../forms/SpanField";
import type { CheckForm } from "./checkDraft";

/** A line or two; each box grows by dragging its corner. */
const WHAT_ROWS = 2;
const QUERY_ROWS = 2;

const OUTCOMES: { value: CheckOutcome; label: string }[] = [
  { value: "nothing_found", label: OUTCOME_LABEL.nothing_found },
  { value: "could_not_check", label: OUTCOME_LABEL.could_not_check },
];

interface FieldsProps {
  form: CheckForm;
  onForm: (f: CheckForm) => void;
}

/** Why a check couldn't be run, and words for it: required for Other, optional for any other reason. */
function ReasonFields({ form, onForm }: FieldsProps): ReactElement {
  return (
    <>
      <Field label="Why couldn't you check?">
        <select
          className="select"
          value={form.reason}
          onChange={(e) => onForm({ ...form, reason: e.target.value as CheckReason })}
        >
          {Object.entries(REASON_LABEL).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </Field>
      <Field label={form.reason === "other" ? "What stopped you?" : "What stopped you? (optional)"}>
        <input
          className="input"
          value={form.reasonText}
          onChange={(e) => onForm({ ...form, reasonText: e.target.value })}
        />
      </Field>
    </>
  );
}

export function CheckFields({ form, onForm }: FieldsProps): ReactElement {
  const set = (changes: Partial<CheckForm>): void => onForm({ ...form, ...changes });
  return (
    <>
      <Field label="What did you check?" hint="What you looked for, and where: a value, a behaviour, some hosts.">
        <textarea
          className="textarea"
          rows={WHAT_ROWS}
          value={form.what}
          onChange={(e) => set({ what: e.target.value })}
        />
      </Field>
      <SourceField
        label="Where did you look?"
        source={form.platform}
        otherSource={form.otherPlatform}
        onChange={({ source, otherSource }) => set({ platform: source, otherPlatform: otherSource })}
      />
      <DataSourceField value={form.dataSource} onChange={(dataSource) => set({ dataSource })} />
      <Field label="The search or command you ran (optional)">
        <textarea
          className="textarea mono"
          rows={QUERY_ROWS}
          value={form.query}
          onChange={(e) => set({ query: e.target.value })}
        />
      </Field>
      <SpanField value={form.span} onChange={(span) => set({ span })} />
      <Field label="What came of it">
        <Seg value={form.outcome} options={OUTCOMES} onChange={(outcome) => set({ outcome })} />
      </Field>
      {form.outcome === "could_not_check" && <ReasonFields form={form} onForm={onForm} />}
    </>
  );
}
