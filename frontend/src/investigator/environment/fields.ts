// The Environment page's tabs and the columns of its subnet, service, trust, and baseline lists.
import type { Band } from "@shared/types";
import type { EnvValue, EnvValues } from "./types";

/** The lists edited row by row. */
export type ListKind = "subnets" | "services" | "trusts" | "baselines";
export type Tab = "systems" | ListKind | "uploads" | "cop";

/** How a field is shown and edited: text, a space (red, grey or blue), a system picked from the list,
 * or long text. */
export type FieldType = "text" | "band" | "system" | "textarea";

export interface FieldDef {
  key: string;
  label: string;
  type?: FieldType;
  mono?: boolean;
}

/** Each list's columns, in order; the form edits the same fields. */
export const FIELDS: Record<ListKind, FieldDef[]> = {
  subnets: [
    { key: "cidr", label: "CIDR", mono: true },
    { key: "name", label: "Name" },
    { key: "band", label: "Space", type: "band" },
    { key: "notes", label: "Notes" },
  ],
  services: [
    { key: "name", label: "Service" },
    { key: "system_id", label: "System", type: "system" },
    { key: "port", label: "Port", mono: true },
    { key: "notes", label: "Notes" },
  ],
  trusts: [
    { key: "from_system_id", label: "From", type: "system" },
    { key: "to_system_id", label: "To", type: "system" },
    { key: "label", label: "Kind of trust" },
    { key: "notes", label: "Notes" },
  ],
  baselines: [
    { key: "system_id", label: "System", type: "system" },
    { key: "text", label: "Normal behaviour", type: "textarea" },
  ],
};

/** A new subnet's space: the team's own network. */
export const DEFAULT_SPACE: Band = "blue";

/** The spaces a subnet can be in, as the form offers them (the default first). */
export const SPACES: readonly { value: Band; label: string }[] = [
  { value: "blue", label: "Blue (our network)" },
  { value: "grey", label: "Grey (outside)" },
  { value: "red", label: "Red (attacker)" },
];

/** A space's name in the form and the table; a value the page does not know is shown as it is. */
export function spaceLabel(band: string): string {
  return SPACES.find((s) => s.value === band)?.label ?? band;
}

/** One row of a list, in a sentence ("Add subnet"). */
export const SINGULAR: Record<ListKind, string> = {
  subnets: "subnet",
  services: "service",
  trusts: "trust",
  baselines: "baseline",
};

/** What a list is for, above it. */
export const HINT: Partial<Record<ListKind, string>> = {
  subnets:
    "Systems in a subnet sit in its space: blue for our network, grey for outside, red for the attacker's. Other addresses land in blue when internal and grey otherwise, until someone reclassifies them.",
  trusts: "Trust relationships draw as static lines on the network map.",
  baselines: "What normal looks like for a system; the coach uses it to question anomalies.",
};

/** What a field left empty is saved as. */
const EMPTY_VALUE: Record<FieldType, EnvValue> = { text: "", textarea: "", band: DEFAULT_SPACE, system: null };

/** The body a save sends: every field of the list, empty ones as their type's empty value. */
export function saveBody(fields: FieldDef[], v: EnvValues): Record<string, EnvValue> {
  return Object.fromEntries(fields.map((f) => [f.key, v[f.key] ?? EMPTY_VALUE[f.type ?? "text"]]));
}

/** A field's text, or "" when it holds none. */
export function textOf(v: EnvValue | undefined): string {
  return typeof v === "string" ? v : "";
}
