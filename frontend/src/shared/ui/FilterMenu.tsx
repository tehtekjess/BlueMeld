import type { ReactElement } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "./Button";
import { cx } from "./cx";
import { FilterChecklist, type FilterChecklistProps } from "./FilterChecklist";
import { Menu } from "./Menu";

export interface FilterMenuProps extends Omit<FilterChecklistProps, "legendHidden" | "one"> {
  /** What the button shows: what is filtered by ("Requirement"), or what is chosen ("Requirement 2"). */
  label: string;
  /** Its accessible name, which holds the label: "Filter by requirement: Requirement 2". */
  name: string;
}

/** A button that opens a checklist which filters a list. It reads as pressed while something is ticked. */
export function FilterMenu({ label, name, ...checklist }: FilterMenuProps): ReactElement {
  return (
    <Menu
      trigger={(open, isOpen) => (
        <Button
          size="sm"
          className={cx("btn-toggle", checklist.chosen.size > 0 && "on")}
          aria-label={name}
          aria-expanded={isOpen}
          onClick={open}
        >
          {label}
          <ChevronDown size={13} aria-hidden />
        </Button>
      )}
    >
      {() => (
        <div className="filter-menu">
          <FilterChecklist {...checklist} />
        </div>
      )}
    </Menu>
  );
}
