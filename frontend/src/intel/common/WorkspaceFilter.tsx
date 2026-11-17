import type { ReactElement } from "react";
import { useLabels } from "@shared/auth";
import { QueryState } from "@shared/ui/QueryState";
import { useWorkspaces } from "./hooks";

interface WorkspaceFilterProps {
  value: string;
  onChange: (workspaceId: string) => void;
  widthPx: number;
}

/** "All workspaces" or one workspace; a load error with Try again in its place when the workspaces fail. */
export function WorkspaceFilter({ value, onChange, widthPx }: WorkspaceFilterProps): ReactElement {
  const labels = useLabels();
  const { list: workspaces, query } = useWorkspaces();
  const noun = labels.workspaces.toLowerCase() || "workspaces";
  if (query.isError && query.data === undefined)
    return <QueryState query={query} errorTitle={`Could not load the ${noun}`} />;
  return (
    <select
      className="select"
      style={{ width: widthPx }}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      aria-label="Workspace"
    >
      <option value="">All {noun}</option>
      {workspaces.map((w) => (
        <option key={w.id} value={w.id}>
          {w.name}
        </option>
      ))}
    </select>
  );
}
