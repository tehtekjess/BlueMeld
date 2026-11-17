// The COP system dialog's form: its fields, its starting values, and the request body.
import type { CopSystem } from "@shared/types";

const FORM_FIELDS = ["label", "kind", "device_type", "band", "role", "owner", "criticality", "zone", "layer"] as const;
type FormField = (typeof FORM_FIELDS)[number];

/** The editable fields of a COP system, as the form holds them. */
export type CopSystemForm = Record<FormField, string>;

/** One identifier row of the form. */
export interface IdentifierDraft {
  type: string;
  value: string;
}

/** A new system's form: a blue baseline host. */
const NEW_SYSTEM: Readonly<CopSystemForm> = {
  label: "",
  kind: "host",
  device_type: "",
  band: "blue",
  role: "",
  owner: "",
  criticality: "",
  zone: "",
  layer: "baseline",
};

/** The form for `system`; an empty field takes the new-system default. */
export function formFrom(system: CopSystem | null): CopSystemForm {
  const form = { ...NEW_SYSTEM };
  if (system) for (const k of FORM_FIELDS) form[k] = system[k] || NEW_SYSTEM[k];
  return form;
}

/** The request body: the fields and the identifiers that have a value, trimmed. */
export function systemBody(
  form: CopSystemForm,
  idents: IdentifierDraft[],
): CopSystemForm & { identifiers: IdentifierDraft[] } {
  return {
    ...form,
    identifiers: idents.filter((i) => i.value.trim()).map((i) => ({ type: i.type, value: i.value.trim() })),
  };
}
