import type { ReactElement } from "react";
import { versionStateClass } from "./status";

const VERSION_STATE_LABEL: Readonly<Record<string, string>> = {
  pending: "awaiting decision",
  accepted: "accepted",
  returned: "returned",
  recalled: "recalled",
  superseded: "superseded",
};

/** A version's state as a badge. */
export function VersionState({ state }: { state: string }): ReactElement {
  return <span className={`badge ${versionStateClass(state)}`}>{VERSION_STATE_LABEL[state] || state}</span>;
}
