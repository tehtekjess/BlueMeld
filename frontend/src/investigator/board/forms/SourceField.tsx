// Where a search was run: a choice of sources, and the source's name when it is Other.
import type { ReactElement } from "react";
import { Field } from "@shared/ui/Field";
import { OTHER_SOURCE, SEARCH_SOURCES } from "./sources";

export interface SourceFieldProps {
  label: string;
  source: string;
  /** The name typed for Other. */
  otherSource: string;
  onChange: (s: { source: string; otherSource: string }) => void;
}

export function SourceField({ label, source, otherSource, onChange }: SourceFieldProps): ReactElement {
  return (
    <>
      <Field label={label}>
        <select className="select" value={source} onChange={(e) => onChange({ source: e.target.value, otherSource })}>
          {SEARCH_SOURCES.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      </Field>
      {source === OTHER_SOURCE && (
        <Field label="Name the source">
          <input
            className="input"
            value={otherSource}
            onChange={(e) => onChange({ source, otherSource: e.target.value })}
          />
        </Field>
      )}
    </>
  );
}
