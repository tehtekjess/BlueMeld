import type { ReactElement } from "react";
import type { HypothesisVerdict } from "../types";
import { verdictLabel } from "./verdicts";

const BADGE: Readonly<Record<HypothesisVerdict, string>> = {
  testing: "badge badge-info",
  supported: "badge badge-ok",
  refuted: "badge",
};

/** What testing has shown of a hypothesis: Testing, Supported or Refuted. */
export function VerdictBadge({ verdict }: { verdict: HypothesisVerdict }): ReactElement {
  return <span className={BADGE[verdict]}>{verdictLabel(verdict)}</span>;
}
