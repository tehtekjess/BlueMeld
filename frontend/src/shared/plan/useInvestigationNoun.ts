// What the organization calls an investigation.
import { useLabels } from "../auth";
import { withArticle } from "../format";

export interface InvestigationNoun {
  /** "investigation", in the middle of a sentence. */
  one: string;
  /** "investigations" */
  many: string;
  /** "an investigation" */
  a: string;
  /** The same at the start of one: "Investigation" and "Investigations". */
  head: { one: string; many: string };
}

export function useInvestigationNoun(): InvestigationNoun {
  const labels = useLabels();
  const head = { one: labels.investigation || "Investigation", many: labels.investigations || "Investigations" };
  const one = head.one.toLowerCase();
  return { one, many: head.many.toLowerCase(), a: withArticle(one), head };
}
