// Add findings' first step: where it was found, the search and its span and link, and what was found; or, with
// "I found nothing", what was looked for and in which data source, logged as a check.
import type { ReactElement } from "react";
import { Field } from "@shared/ui/Field";
import { Term } from "@shared/ui/Term";
import { DataSourceField } from "../forms/DataSourceField";
import { SourceField } from "../forms/SourceField";
import { SearchLinkField } from "../forms/SearchLinkField";
import { SpanField } from "../forms/SpanField";
import type { FindingsForm } from "./findingsDraft";

/** About four fields tall; it grows by dragging its corner. */
const TEXT_ROWS = 6;
const QUERY_ROWS = 2;
const LOOKED_FOR_ROWS = 2;

export interface FindingsFieldsProps {
  form: FindingsForm;
  onForm: (f: FindingsForm) => void;
  /** Ctrl+Enter in the paste area: review. */
  onReview: () => void;
}

type Part = Pick<FindingsFieldsProps, "form" | "onForm">;

/** Where it was found (or looked for), and the name of another source. */
function SourceFields({ form, onForm }: Part): ReactElement {
  return (
    <SourceField
      label={form.nothingFound ? "Where did you look?" : "Where did you find this?"}
      source={form.source}
      otherSource={form.otherSource}
      onChange={(changes) => onForm({ ...form, ...changes })}
    />
  );
}

/** The search, and the span and link that describe it: with findings, once there is a search to describe. */
function SearchFields({ form, onForm }: Part): ReactElement {
  const searched = !!form.query.trim();
  return (
    <>
      <Field
        label="The search or command you ran (optional)"
        hint={form.nothingFound ? "Kept with the check." : "Saved as a query card; the findings reply to it."}
      >
        <textarea
          className="textarea mono"
          rows={QUERY_ROWS}
          value={form.query}
          onChange={(e) => onForm({ ...form, query: e.target.value })}
        />
      </Field>
      {(searched || form.nothingFound) && (
        <SpanField value={form.span} onChange={(span) => onForm({ ...form, span })} />
      )}
      {searched && !form.nothingFound && (
        <SearchLinkField value={form.link} onChange={(link) => onForm({ ...form, link })} />
      )}
    </>
  );
}

/** What was found, kept as evidence, and its caption. */
function FoundFields({ form, onForm, onReview }: FindingsFieldsProps): ReactElement {
  return (
    <>
      <Field
        label="What you found"
        hint={
          <>
            Paste the results, the detection, the log lines or the email, as they are. It is kept as{" "}
            <Term id="evidence">evidence</Term>.
          </>
        }
      >
        <textarea
          className="textarea mono"
          rows={TEXT_ROWS}
          value={form.text}
          onChange={(e) => onForm({ ...form, text: e.target.value })}
          onKeyDown={(e) => e.key === "Enter" && (e.ctrlKey || e.metaKey) && onReview()}
        />
      </Field>
      <Field label="Caption (optional)" hint="Left empty, BlueMeld writes one from what it reads.">
        <input className="input" value={form.caption} onChange={(e) => onForm({ ...form, caption: e.target.value })} />
      </Field>
    </>
  );
}

/** What was looked for, and where: the check "I found nothing" logs. */
function NothingFields({ form, onForm }: Part): ReactElement {
  return (
    <>
      <Field
        label="What did you look for?"
        hint={
          <>
            It is logged as a <Term id="check">check</Term>, not evidence, so nobody runs the search again.
          </>
        }
      >
        <textarea
          className="textarea"
          rows={LOOKED_FOR_ROWS}
          value={form.lookedFor}
          onChange={(e) => onForm({ ...form, lookedFor: e.target.value })}
        />
      </Field>
      <DataSourceField value={form.dataSource} onChange={(dataSource) => onForm({ ...form, dataSource })} />
    </>
  );
}

export function FindingsFields(props: FindingsFieldsProps): ReactElement {
  const { form, onForm } = props;
  return (
    <>
      <SourceFields form={form} onForm={onForm} />
      <SearchFields form={form} onForm={onForm} />
      <label className="check small">
        <input
          type="checkbox"
          checked={form.nothingFound}
          onChange={(e) => onForm({ ...form, nothingFound: e.target.checked })}
        />{" "}
        I found nothing
      </label>
      {form.nothingFound ? <NothingFields form={form} onForm={onForm} /> : <FoundFields {...props} />}
    </>
  );
}
