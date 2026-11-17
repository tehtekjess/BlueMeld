import { useEffect, type ReactElement } from "react";
import { useTeamRequirements, type RequirementsKey } from "./data";

interface RequirementSelectProps {
  /** The bundle's key of the requirements list, so its live topic reloads it. */
  listKey: RequirementsKey;
  /** The chosen requirement's id; empty for none. */
  value: string;
  onChange: (id: string) => void;
  /** The select's id, for a visible label (`<label htmlFor>`); without one it is named "Requirement". */
  id?: string;
}

/** File a question under a requirement (optional): the requirements that are not closed. Nothing shows while there
 * are none. A choice whose requirement closes meanwhile goes back to none, so the next question is not refused. */
export function RequirementSelect({ listKey, value, onChange, id }: RequirementSelectProps): ReactElement | null {
  const q = useTeamRequirements(listKey);
  const open = (q.data ?? []).filter((r) => r.status !== "closed");
  const gone = !!q.data && !!value && !open.some((r) => r.id === value);
  useEffect(() => {
    if (gone) onChange("");
  }, [gone, onChange]);
  if (!open.length) return null;
  return (
    <select
      id={id}
      className="select"
      value={gone ? "" : value}
      onChange={(e) => onChange(e.target.value)}
      aria-label={id ? undefined : "Requirement"}
    >
      <option value="">Not under a requirement</option>
      {open.map((r, i) => (
        <option key={r.id} value={r.id}>
          {i + 1}. {r.text}
        </option>
      ))}
    </select>
  );
}
