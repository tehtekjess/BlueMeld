import type { ReactElement } from "react";
import { plural } from "../format";
import { FilterMenu } from "../ui/FilterMenu";
import { ToggleButton } from "../ui/ToggleButton";
import type { PlanFilter } from "./planFilter";
import { placesOf, type PlanRows } from "./planRows";
import { tacticNameIn } from "./hypotheses";

export interface PlanFiltersProps {
  plan: PlanRows;
  filter: PlanFilter;
  /** Narrow the list to this too. */
  onFilter: (to: Partial<PlanFilter>) => void;
}

/** What the list can be narrowed to, one press each: what is still open, the reader's own questions (for someone who
 * can own one), and what would help answer a requirement. The tactics' own strip narrows it to a tactic, which is named
 * here, where pressing it shows the others again. */
export function PlanFilters({ plan, filter, onFilter }: PlanFiltersProps): ReactElement {
  return (
    <div className="plan-filters" role="group" aria-label="Show only">
      <ToggleButton on={filter.open} onChange={(open) => onFilter({ open })}>
        Still open
      </ToggleButton>
      {plan.owns && (
        <ToggleButton on={filter.mine} onChange={(mine) => onFilter({ mine })}>
          Mine
        </ToggleButton>
      )}
      <RequirementFilter plan={plan} chosen={filter.requirements} onFilter={onFilter} />
      {filter.tactic !== null && (
        <ToggleButton on onChange={() => onFilter({ tactic: null })}>
          Only {tacticNameIn(plan.groups, filter.tactic)}
        </ToggleButton>
      )}
    </div>
  );
}

/** "Requirement"; the one that is chosen, "Requirement 2"; or how many are. */
function requirementLabel(chosen: readonly string[], places: ReadonlyMap<string, number>): string {
  const [one] = chosen;
  if (one === undefined) return "Requirement";
  return chosen.length === 1 ? `Requirement ${places.get(one) ?? ""}` : plural(chosen.length, "requirement");
}

type RequirementFilterProps = Pick<PlanFiltersProps, "plan" | "onFilter"> & { chosen: readonly string[] };

/** The requirements, to tick; none while there are none. */
function RequirementFilter({ plan, chosen, onFilter }: RequirementFilterProps): ReactElement | null {
  const listed = plan.requirements ?? [];
  if (listed.length === 0) return null;
  const label = requirementLabel(chosen, placesOf(listed));
  return (
    <FilterMenu
      label={label}
      name={chosen.length ? `Filter by requirement: ${label}` : "Filter by requirement"}
      legend="Only what would help answer"
      items={listed.map((r, i) => ({ id: r.id, label: `${i + 1}. ${r.text}` }))}
      chosen={new Set(chosen)}
      onChange={(next) => onFilter({ requirements: listed.map((r) => r.id).filter((id) => next.has(id)) })}
      find="Find a requirement"
      none="There are no requirements yet."
    />
  );
}
