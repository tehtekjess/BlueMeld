// A link to a search: where the team opens it again (the search's page in Splunk, Kibana, Falcon, …).
import type { ReactElement } from "react";
import { Field } from "@shared/ui/Field";

export interface SearchLinkFieldProps {
  value: string;
  onChange: (link: string) => void;
}

export function SearchLinkField({ value, onChange }: SearchLinkFieldProps): ReactElement {
  return (
    <Field label="Link to the search (optional)" hint="An http or https address, such as the search's page.">
      <input className="input" type="url" value={value} onChange={(e) => onChange(e.target.value)} />
    </Field>
  );
}
