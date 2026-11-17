import type { ReactElement } from "react";
import { Field } from "@shared/ui/Field";
import { QueryState, type QueryLike } from "@shared/ui/QueryState";
import type { ApiClientRow, Stage } from "../data";
import { stageKey } from "../slug";

interface ExternalStageFieldsProps {
  stage: Stage;
  /** The API clients the service account is chosen from. */
  clients: QueryLike<ApiClientRow[]>;
  onChange: (patch: Partial<Stage>) => void;
}

/** An external stage's label, key, service account and approval right. A saved stage keeps its key. */
export function ExternalStageFields({ stage: s, clients, onChange }: ExternalStageFieldsProps): ReactElement {
  return (
    <div className="stage-fields">
      <Field label="Display label" hint="What investigators see when a TTP report is returned">
        <input
          className="input"
          value={s.label}
          onChange={(e) => onChange({ label: e.target.value, key: s.id ? s.key : stageKey(e.target.value) || s.key })}
        />
      </Field>
      <Field label="Key">
        <input
          className="input mono"
          value={s.key}
          disabled={!!s.id}
          onChange={(e) => onChange({ key: stageKey(e.target.value) })}
        />
      </Field>
      <ServiceAccountField
        value={s.service_client_id}
        clients={clients}
        onChange={(id) => onChange({ service_client_id: id })}
      />
      <label className="check small" style={{ alignSelf: "end", paddingBottom: 6 }}>
        <input
          type="checkbox"
          checked={s.may_approve_actions}
          onChange={(e) => onChange({ may_approve_actions: e.target.checked })}
        />{" "}
        May approve action requests (needs actions:approve)
      </label>
    </div>
  );
}

interface ServiceAccountFieldProps {
  /** The chosen client's id; null for none. */
  value: string | null;
  clients: QueryLike<ApiClientRow[]>;
  onChange: (id: string | null) => void;
}

/** The stage's service account, from the API clients. If they fail to load, their load error with Try again
 * stands in place of the list. */
function ServiceAccountField({ value, clients, onChange }: ServiceAccountFieldProps): ReactElement {
  if (clients.isError && clients.data === undefined)
    return (
      <Field label="Service account">
        <QueryState query={clients} errorTitle="Could not load the API clients" />
      </Field>
    );
  return (
    <Field
      label="Service account"
      hint={!clients.data?.length ? "Create an API client with reports:review under Integrations first" : undefined}
    >
      <select className="select" value={value ?? ""} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">Choose…</option>
        {clients.data?.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
            {!c.scopes.includes("reports:review") ? " (missing reports:review)" : ""}
            {!c.active ? " (inactive)" : ""}
          </option>
        ))}
      </select>
    </Field>
  );
}
