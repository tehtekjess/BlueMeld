import type { ReactElement } from "react";
import { useLabels } from "@shared/auth";
import type { QueryLike } from "@shared/ui/QueryState";
import { QueryView } from "@shared/ui/QueryView";
import { ROLE_LABELS, type AdminWorkspace } from "../data";
import { toggled } from "../sets";
import { ORG_ROLES } from "./userForm";

interface RoleEditorProps {
  orgRoles: Set<string>;
  onOrgRoles: (roles: Set<string>) => void;
  /** The role in each workspace by id; "" for no access. */
  wsRoles: Record<string, string>;
  onWsRoles: (roles: Record<string, string>) => void;
  /** The workspaces a role can be granted in. */
  workspaces: QueryLike<AdminWorkspace[]>;
  /** Editing yourself: your own admin role can't be removed. */
  isSelf: boolean;
}

/** A user's organization roles as checkboxes, and a role per workspace. */
export function RoleEditor({
  orgRoles,
  onOrgRoles,
  wsRoles,
  onWsRoles,
  workspaces,
  isSelf,
}: RoleEditorProps): ReactElement {
  const labels = useLabels();
  return (
    <div className="role-editor">
      <div className="section-title">Organization roles</div>
      <div className="check-grid">
        {ORG_ROLES.map((r) => (
          <label key={r}>
            <input
              type="checkbox"
              checked={orgRoles.has(r)}
              onChange={(e) => onOrgRoles(toggled(orgRoles, r, e.target.checked))}
              disabled={isSelf && r === "admin"}
            />
            {ROLE_LABELS[r]}
            {r === "intel_lead" && <span className="tiny faint">(forwards, publishes)</span>}
          </label>
        ))}
      </div>
      <div className="section-title" style={{ marginTop: 6 }}>
        Workspace roles
      </div>
      <QueryView
        query={workspaces}
        errorTitle={`Could not load the ${(labels.workspaces || "workspaces").toLowerCase()}`}
        empty={<div className="small muted">No workspaces yet.</div>}
      >
        {(rows) =>
          rows.map((w) => (
            <div key={w.id} className="ws-role">
              <span>{w.name}</span>
              <select
                className="select"
                value={wsRoles[w.id] ?? ""}
                onChange={(e) => onWsRoles({ ...wsRoles, [w.id]: e.target.value })}
              >
                <option value="">No access</option>
                <option value="investigator">Investigator</option>
                <option value="lead">Lead</option>
              </select>
            </div>
          ))
        }
      </QueryView>
    </div>
  );
}
