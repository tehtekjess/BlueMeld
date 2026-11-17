import type { ReactElement } from "react";
import { AutoTextarea } from "@shared/ui/AutoTextarea";
import { Field } from "@shared/ui/Field";
import type { BulletinForm } from "./form";
import { IndicatorEditor } from "./IndicatorEditor";
import { TechniquePicker } from "./TechniquePicker";
import type { SetField } from "./useBulletinForm";

interface ComposerFieldsProps {
  form: BulletinForm;
  set: SetField;
  readOnly: boolean;
  /** Focus the title (a new draft). */
  autoFocus: boolean;
}

/** What the bulletin says: title, text, target class, techniques and released indicators. */
export function ComposerFields({ form, set, readOnly, autoFocus }: ComposerFieldsProps): ReactElement {
  return (
    <div className="panel panel-pad col" style={{ gap: 14, minWidth: 0 }}>
      <Field label="Title">
        <input
          className="input"
          value={form.title}
          onChange={(e) => set("title", e.target.value)}
          disabled={readOnly}
          autoFocus={autoFocus}
        />
      </Field>
      <Field label="What happened" hint="Sanitized: no workspace names, hostnames, or people unless intended.">
        <AutoTextarea value={form.body} onChange={(e) => set("body", e.target.value)} minRows={3} disabled={readOnly} />
      </Field>
      <Field label="What to look for">
        <AutoTextarea
          value={form.what_to_look_for}
          onChange={(e) => set("what_to_look_for", e.target.value)}
          minRows={3}
          disabled={readOnly}
        />
      </Field>
      <Field label="Target class" hint="Who is likely targeted, e.g. finance departments">
        <input
          className="input"
          value={form.target_class}
          onChange={(e) => set("target_class", e.target.value)}
          disabled={readOnly}
        />
      </Field>
      <Field label="Techniques">
        <TechniquePicker value={form.technique_ids} onChange={(v) => set("technique_ids", v)} disabled={readOnly} />
      </Field>
      <Field label="Released indicators">
        <IndicatorEditor value={form.indicators} onChange={(v) => set("indicators", v)} disabled={readOnly} />
      </Field>
    </div>
  );
}
