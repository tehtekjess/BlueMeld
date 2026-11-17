import type { ReactElement } from "react";
import type { Question } from "@shared/types";
import type { ForFilter, StatusFilter } from "./filtering";

interface QuestionFiltersProps {
  status: StatusFilter;
  setStatus: (v: StatusFilter) => void;
  forWhom: ForFilter;
  setForWhom: (v: ForFilter) => void;
  counts: Record<Question["status"], number>;
  teamName: string;
  cell: string;
}

/** The status and audience filter chips of the questions tab. */
export function QuestionFilters({
  status,
  setStatus,
  forWhom,
  setForWhom,
  counts,
  teamName,
  cell,
}: QuestionFiltersProps): ReactElement {
  const statusChips: [StatusFilter, string][] = [
    ["open", `Open ${counts.open}`],
    ["answered", `Answered ${counts.answered}`],
    ["cant", `Can't answer ${counts.cant}`],
    ["all", "All"],
  ];
  const forChips: [ForFilter, string][] = [
    ["all", "For anyone"],
    ["me", "For me or my team"],
    ["team", `Everyone in ${teamName}`],
    ["intel", `Everyone in the ${cell}`],
  ];
  return (
    <>
      <div className="lc-chips" role="group" aria-label="Filter by status">
        {statusChips.map(([k, t]) => (
          <button key={k} type="button" className={status === k ? "on" : ""} onClick={() => setStatus(k)}>
            {t}
          </button>
        ))}
      </div>
      <div className="lc-chips" role="group" aria-label="Filter by who it is for">
        {forChips.map(([k, t]) => (
          <button key={k} type="button" className={forWhom === k ? "on" : ""} onClick={() => setForWhom(k)}>
            {t}
          </button>
        ))}
      </div>
    </>
  );
}
