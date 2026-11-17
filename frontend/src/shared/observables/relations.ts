// How a relation between two values reads: "cdn-update.example resolves to 203.0.113.44", seen
// from either value ("resolves to 203.0.113.44" on the domain, "cdn-update.example resolves to
// it" on the address).

import type { ObservableRelation, RelationVerb } from "../types";

/** The relations a person can record, in the order the dialog offers them, and how each reads. */
export const RELATION_VERBS: readonly { value: RelationVerb; label: string; hint: string }[] = [
  { value: "resolves_to", label: "resolves to", hint: "a name and the address it resolves to" },
  { value: "parent_of", label: "is the parent of", hint: "a process and one it started" },
  { value: "contains", label: "contains", hint: "an archive, a message or a disk and what is in it" },
  { value: "related_to", label: "is related to", hint: "any other link you can explain in the note" },
];

/** How a verb reads between two values: "resolves to". */
export function verbLabel(verb: RelationVerb): string {
  return RELATION_VERBS.find((v) => v.value === verb)?.label ?? verb.replace("_", " ");
}

/** The sentence a relation makes, from the value it is listed on: the words before and after the other value. */
export function relationWords(r: ObservableRelation): { before: string; after: string } {
  const verb = verbLabel(r.verb);
  return r.direction === "out" ? { before: `${verb} `, after: "" } : { before: "", after: ` ${verb} it` };
}

/** The whole sentence, for a toast or a button's name: "cdn-update.example resolves to 203.0.113.44". */
export function relationSentence(from: string, verb: RelationVerb, to: string): string {
  return `${from} ${verbLabel(verb)} ${to}`;
}
