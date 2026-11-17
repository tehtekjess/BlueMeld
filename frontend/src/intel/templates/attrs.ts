// The field kinds and attributes the template editor offers, and how an attribute's value reads.
import type { FieldKind } from "@shared/types";
import { typeLabel } from "@shared/observables/labels";
import type { AttrKey, AttrValue } from "./fields";

/** Field kinds, in menu order: [kind, label]. */
export const KINDS: readonly (readonly [FieldKind, string])[] = [
  ["observable", "Observable"],
  ["system", "System"],
  ["evidence", "Evidence"],
  ["event", "Event"],
  ["support", "Events or evidence"],
  ["text", "Text"],
  ["enum", "Choice"],
  ["number", "Number"],
];
/** A kind's label; unknown kinds (from the server) have none. */
export const KIND_LABEL: Readonly<Record<string, string | undefined>> = Object.fromEntries(KINDS);

/** How an attribute is edited. */
export type AttrKind = "text" | "kind" | "requirement" | "role" | "bool" | "number" | "list" | "types" | "subtypes";

/** One editable attribute of a field. */
export interface Attr {
  key: AttrKey;
  label: string;
  type: AttrKind;
  /** Offered only for these field kinds. */
  kinds?: FieldKind[];
  hint?: string;
}

export const ATTRS: readonly Attr[] = [
  { key: "label", label: "Label", type: "text" },
  { key: "kind", label: "Kind", type: "kind" },
  { key: "requirement", label: "Requirement", type: "requirement" },
  {
    key: "required_group",
    label: "Required group",
    type: "text",
    hint: "Fields sharing a group are one-of: any one satisfies the requirement.",
  },
  { key: "help", label: "Help", type: "text" },
  { key: "types", label: "Observable types", type: "types", kinds: ["observable"] },
  { key: "types", label: "Evidence types", type: "types", kinds: ["evidence"] },
  {
    key: "subtypes",
    label: "Subtypes",
    type: "subtypes",
    kinds: ["observable"],
    hint: "Narrow the accepted types (e.g. only SHA-256 hashes).",
  },
  { key: "multiple", label: "Several values", type: "bool", kinds: ["observable", "system"] },
  {
    key: "ioc",
    label: "IOC hint",
    type: "bool",
    kinds: ["observable"],
    hint: "Suggest flagging values in this field as IOC candidates.",
  },
  { key: "role", label: "System role", type: "role", kinds: ["system"] },
  { key: "min", label: "Minimum", type: "number", kinds: ["evidence", "event", "support"] },
  { key: "options", label: "Options", type: "list", kinds: ["enum"], hint: "One per line." },
  {
    key: "context",
    label: "Autofill context words",
    type: "list",
    kinds: ["observable"],
    hint: "Words near a value that suggest this field (e.g. from, sender). One per line.",
  },
];

/** The value an attribute starts from when it is set here with nothing to inherit. */
const DEFAULT_VALUE: Readonly<Record<AttrKind, () => AttrValue>> = {
  bool: () => true,
  number: () => 1,
  list: () => [],
  types: () => [],
  subtypes: () => [],
  kind: () => "observable",
  requirement: () => "recommended",
  role: () => "affected",
  text: () => "",
};

export function defaultFor(a: Attr): AttrValue {
  return DEFAULT_VALUE[a.type]();
}

/** An inherited value as the editor shows it. */
export function attrText(a: Attr, v: AttrValue): string {
  if (Array.isArray(v)) return v.length ? v.map((x) => (a.type === "types" ? typeLabel(x) : x)).join(", ") : "none";
  if (typeof v === "boolean") return v ? "yes" : "no";
  const text = String(v);
  if (a.type === "kind") return KIND_LABEL[text] || text;
  return text;
}

/** Narrowing for the attribute inputs: the value when it has the input's shape. */
export const asText = (v: AttrValue | null | undefined): string | undefined => (typeof v === "string" ? v : undefined);
export const asNumber = (v: AttrValue | null | undefined): number | undefined =>
  typeof v === "number" ? v : undefined;
export const asList = (v: AttrValue | null | undefined): string[] | undefined => (Array.isArray(v) ? v : undefined);
