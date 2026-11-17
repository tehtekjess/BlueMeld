import { useMemo, useState, type ReactElement } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { FileUp, Pencil, Search, UserPlus } from "lucide-react";
import { api } from "@shared/api";
import { useRefreshMe } from "@shared/auth";
import { ago } from "@shared/format";
import { Avatar } from "@shared/ui/Avatar";
import { Button } from "@shared/ui/Button";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import { Tlp } from "@shared/ui/Tlp";
import { toastError } from "@shared/toast";
import { ROLE_LABELS, keys, useUsers, useWorkspaces, type AdminUser } from "./data";
import { FileButton } from "@shared/ui/FileButton";
import { PageHead } from "./common/PageHead";
import { UserModal } from "./users/UserModal";

interface ImportResult {
  created: number;
  updated: number;
  errors: string[];
}

/** The organization's people: search, CSV import, and the dialog that edits one. */
export function UsersPage(): ReactElement {
  const { data: users, isLoading, error, refetch } = useUsers();
  const workspaces = useWorkspaces();
  const qc = useQueryClient();
  const refreshMe = useRefreshMe();
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<AdminUser | "new" | null>(null);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<ImportResult | null>(null);
  const ws = useMemo(() => Object.fromEntries((workspaces.data ?? []).map((w) => [w.id, w.name])), [workspaces.data]);
  const filtered = useMemo(() => matchingUsers(users ?? [], q, ws), [users, q, ws]);

  const importCsv = async (f: File): Promise<void> => {
    setImporting(true);
    try {
      const r = await api.upload<ImportResult>("/admin/import/users", { file: f });
      setImportResult(r);
      void qc.invalidateQueries({ queryKey: keys.users });
      void qc.invalidateQueries({ queryKey: keys.workspaces }); // imported roles change the member counts
      void refreshMe(); // the file may have changed the signed-in admin's own row
    } catch (e) {
      toastError(e);
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="page">
      <PageHead
        title="Users"
        sub="Roles are granted per organization and, for investigators and leads, per workspace."
        actions={
          <>
            <FileButton
              accept=".csv,text/csv"
              label="Import CSV"
              icon={<FileUp size={15} />}
              busy={importing}
              onFile={importCsv}
            />
            <Button variant="primary" icon={<UserPlus size={15} />} onClick={() => setEditing("new")}>
              New user
            </Button>
          </>
        }
      />
      <CsvFormat />
      {importResult && <ImportSummary result={importResult} onDismiss={() => setImportResult(null)} />}
      <section className="panel">
        <div className="panel-head">
          <div className="row grow" style={{ maxWidth: 360 }}>
            <Search size={15} className="muted" />
            <input
              className="input"
              placeholder="Search name, email, role, workspace"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <span className="spacer" />
          <span className="small muted">
            {filtered.length} of {users?.length ?? 0}
          </span>
        </div>
        <UsersList
          users={filtered}
          failed={!!error && !users}
          error={error}
          isLoading={isLoading}
          onRetry={() => void refetch()}
          workspaceNames={ws}
          onEdit={setEditing}
        />
      </section>
      {editing && (
        <UserModal user={editing === "new" ? null : editing} workspaces={workspaces} onClose={() => setEditing(null)} />
      )}
    </div>
  );
}

/** Users whose name, email, role or workspace contains the search text. */
function matchingUsers(users: AdminUser[], q: string, ws: Record<string, string>): AdminUser[] {
  const t = q.trim().toLowerCase();
  if (!t) return users;
  return users.filter(
    (u) =>
      u.display_name.toLowerCase().includes(t) ||
      u.email.toLowerCase().includes(t) ||
      u.roles.some((r) => r.role.includes(t) || (r.workspace_id && ws[r.workspace_id]?.toLowerCase().includes(t))),
  );
}

function CsvFormat(): ReactElement {
  return (
    <details className="small muted" style={{ marginBottom: 12 }}>
      <summary style={{ cursor: "pointer" }}>CSV format</summary>
      <div style={{ marginTop: 6 }}>
        Header row: <span className="mono">email,display_name,password,roles,tlp_clearance,executor_groups</span>. Roles
        are separated by <span className="mono">;</span>: org roles by name (
        <span className="mono">intel, intel_lead, management, gold, admin</span>) and workspace roles as{" "}
        <span className="mono">investigator@&lt;workspace-slug&gt;</span> or{" "}
        <span className="mono">lead@&lt;workspace-slug&gt;</span>. Executor groups are separated by{" "}
        <span className="mono">;</span>. Existing emails are updated: a filled-in roles cell replaces their roles, and a
        blank one leaves them unchanged. The import never removes your own admin role. A row whose password is too short
        or too common is skipped, and the result says why.
      </div>
    </details>
  );
}

function ImportSummary({ result, onDismiss }: { result: ImportResult; onDismiss: () => void }): ReactElement {
  return (
    <div
      className={`callout ${result.errors.length ? "callout-warn" : "callout-ok"} small`}
      style={{ marginBottom: 12 }}
    >
      <div>
        Imported: {result.created} created, {result.updated} updated.
        {result.errors.map((e, i) => (
          <div key={i}>{e}</div>
        ))}
      </div>
      <span className="spacer" />
      <Button size="sm" variant="ghost" onClick={onDismiss}>
        Dismiss
      </Button>
    </div>
  );
}

interface UsersListProps {
  users: AdminUser[];
  /** True when the list failed to load and there is nothing to show. */
  failed: boolean;
  error: unknown;
  isLoading: boolean;
  onRetry: () => void;
  workspaceNames: Record<string, string>;
  onEdit: (u: AdminUser) => void;
}

function UsersList({ users, failed, error, isLoading, onRetry, workspaceNames, onEdit }: UsersListProps): ReactElement {
  if (failed) return <LoadError error={error} onRetry={onRetry} title="Could not load the users" />;
  if (isLoading) return <Loading />;
  if (!users.length) return <Empty title="No users match" />;
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>Person</th>
            <th>Roles</th>
            <th>Clearance</th>
            <th>Executor groups</th>
            <th>Sign-in</th>
            <th>Status</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {users.map((u) => (
            <UserRow key={u.id} user={u} workspaceNames={workspaceNames} onEdit={() => onEdit(u)} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

interface UserRowProps {
  user: AdminUser;
  workspaceNames: Record<string, string>;
  onEdit: () => void;
}

function UserRow({ user: u, workspaceNames: ws, onEdit }: UserRowProps): ReactElement {
  return (
    <tr className="clickable" onClick={onEdit}>
      <td>
        <div className="row">
          <Avatar id={u.id} name={u.display_name} />
          <div>
            <div style={{ fontWeight: 600 }}>{u.display_name}</div>
            <div className="small muted">{u.email}</div>
          </div>
        </div>
      </td>
      <td className="wrap">
        <div className="row-wrap">
          {u.roles.length === 0 && <span className="small faint">No roles</span>}
          {u.roles.map((r, i) => (
            <span key={i} className={`badge ${roleBadgeClass(r)}`}>
              {ROLE_LABELS[r.role] ?? r.role}
              {r.workspace_id && ` · ${ws[r.workspace_id] ?? "?"}`}
            </span>
          ))}
        </div>
      </td>
      <td>
        <Tlp tlp={u.tlp_clearance} />
      </td>
      <td className="small">{u.executor_groups.join(", ") || <span className="faint">—</span>}</td>
      <td className="small muted">
        {signInMethod(u)}
        <div className="tiny">{u.last_login_at ? `last ${ago(u.last_login_at)}` : "never signed in"}</div>
      </td>
      <td>{u.active ? <span className="badge badge-ok">Active</span> : <span className="badge">Inactive</span>}</td>
      <td>
        <Button size="sm" variant="ghost" icon={<Pencil size={14} />} aria-label="Edit" />
      </td>
    </tr>
  );
}

/** A role badge's colour: workspace roles plain, admin red, intel roles purple, gold gold, others accent. */
function roleBadgeClass(r: AdminUser["roles"][number]): string {
  if (r.workspace_id) return "";
  if (r.role === "admin") return "badge-danger";
  if (r.role.startsWith("intel")) return "badge-intel";
  if (r.role === "gold") return "badge-gold";
  return "badge-accent";
}

function signInMethod(u: AdminUser): string {
  if (u.sso) return "SSO";
  return u.has_password ? "Password" : "No password";
}
