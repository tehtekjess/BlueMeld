import type { ReactElement } from "react";
import type { PlanRequirement } from "../types";
import { placesOf } from "./planRows";

export interface RequirementChipsProps {
  /** The requirements a hypothesis would help answer. */
  ids: readonly string[];
  /** The requirements on the list, in order. */
  requirements: readonly PlanRequirement[];
}

/** The requirements it would help answer, by their place on the list; each one's words are its tooltip. */
export function RequirementChips({ ids, requirements }: RequirementChipsProps): ReactElement | null {
  const places = placesOf(requirements);
  const shown = requirements.filter((r) => ids.includes(r.id));
  if (shown.length === 0) return null;
  return (
    <ul className="plan-chips" aria-label="Requirements it would help answer">
      {shown.map((r) => (
        <li key={r.id} className="badge badge-outline" title={r.text}>
          Requirement {places.get(r.id)}
        </li>
      ))}
    </ul>
  );
}
