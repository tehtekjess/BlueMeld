// What testing has shown of a hypothesis, in words (SPEC 2.21).
import type { HypothesisVerdict } from "../types";

const LABEL: Readonly<Record<HypothesisVerdict, string>> = {
  testing: "Testing",
  supported: "Supported",
  refuted: "Refuted",
};

/** The verdicts, in the order a hypothesis usually takes them. */
export const VERDICTS = ["testing", "supported", "refuted"] as const satisfies readonly HypothesisVerdict[];

/** A verdict as a person reads it: "Supported". */
export function verdictLabel(verdict: HypothesisVerdict): string {
  return LABEL[verdict];
}
