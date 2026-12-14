import { useState, type ReactElement } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { KeyRound, Pencil, Plus, RefreshCw } from "lucide-react";
import { api } from "@shared/api";
import { fmtTime } from "@shared/format";
import { Button } from "@shared/ui/Button";
import { Confirm } from "@shared/ui/Confirm";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import { useSubmit } from "@shared/ui/useSubmit";
import { toast } from "@shared/toast";
import { keys, useClients, useWorkspaces, type ApiClientRow } from "../data";
import { CopyButton } from "@shared/ui/CopyButton";
import { SecretOnce } from "../common/SecretOnce";
import { ClientModal, type ClientCredentials } from "./ClientModal";

/** The API clients (service accounts): list, create, edit, rotate the secret, and (de)activate. */
export function ClientsPanel(): ReactElement {
  const { data: clients, isLoading, error, refetch } = useClients();
  const { data: workspaces } = useWorkspaces();
  const qc = useQueryClient();
  const [editing, setEditing] = useState<ApiClientRow | "new" | null>(null);
  const [secret, setSecret] = useState<ClientCredentials | null>(null);
  const [rotating, setRotating] = useState<ApiClientRow | null>(null);
  const ws = Object.fromEntries((workspaces ?? []).map((w) => [w.id, w.name]));

  // Waits for the list, so the row's button stays busy until it reads the other way round.
  const toggle = async (c: ApiClientRow): Promise<void> => {
    await api.patch(`/admin/api-clients/${c.id}`, { active: !c.active });
    toast(c.active ? "Client deactivated; its tokens stop working" : "Client activated");
    await qc.invalidateQueries({ queryKey: keys.clients });
  };

  return (
    <section className="panel">
      <div className="panel-head">
        <KeyRound size={16} className="muted" />
        <h3>API clients</h3>
        <Button size="sm" variant="primary" icon={<Plus size={14} />} onClick={() => setEditing("new")}>
          New client
        </Button>
      </div>
      <ClientsList
        clients={clients}
        isLoading={isLoading}
        error={error}
        onRetry={() => void refetch()}
        workspaceNames={ws}
        onEdit={setEditing}
        onRotate={setRotating}
        onToggle={toggle}
      />
      {editing && (
        <ClientModal
          client={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onCreated={(r) => {
            setEditing(null);
            setSecret(r);
          }}
        />
      )}
      {rotating && (
        <Confirm
          title={`Rotate the secret for ${rotating.name}?`}
          body="The current secret stops working immediately for new token requests. Existing tokens expire within the hour."
          confirmLabel="Rotate"
          danger
          onClose={() => setRotating(null)}
          onConfirm={async () => {
            // errors propagate: Confirm stays open and shows them
            const r = await api.post<{ client_id: string; client_secret: string }>(
              `/admin/api-clients/${rotating.id}/rotate`,
            );
            setSecret({ ...r, name: rotating.name });
          }}
        />
      )}
      {secret && <CredentialsOnce secret={secret} onClose={() => setSecret(null)} />}
    </section>
  );
}

interface ClientsListProps {
  clients: ApiClientRow[] | undefined;
  isLoading: boolean;
  error: unknown;
  onRetry: () => void;
  /** Workspace names by id, for the "Workspaces" column. */
  workspaceNames: Record<string, string>;
  onEdit: (c: ApiClientRow) => void;
  onRotate: (c: ApiClientRow) => void;
  /** Switch the client on or off; rejects on failure, resolves once the list shows the change. */
  onToggle: (c: ApiClientRow) => Promise<void>;
}

function ClientsList({ clients, isLoading, error, onRetry, ...row }: ClientsListProps): ReactElement {
  if (error && !clients) return <LoadError error={error} onRetry={onRetry} title="Could not load the API clients" />;
  if (isLoading) return <Loading />;
  if (!clients?.length)
    return (
      <Empty title="No service accounts">
        Create one for each integrating service. Tokens come from POST /v1/oauth/token with client credentials.
      </Empty>
    );
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>Name</th>
            <th>Client ID</th>
            <th>Scopes</th>
            <th>Workspaces</th>
            <th>Status</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {clients.map((c) => (
            <ClientRow key={c.id} client={c} {...row} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

interface ClientRowProps extends Pick<ClientsListProps, "workspaceNames" | "onEdit" | "onRotate" | "onToggle"> {
  client: ApiClientRow;
}

function ClientRow({ client: c, workspaceNames: ws, onEdit, onRotate, onToggle }: ClientRowProps): ReactElement {
  const toggle = useSubmit(() => onToggle(c));
  return (
    <tr>
      <td style={{ fontWeight: 600 }}>
        {c.name}
        <div className="tiny faint">created {fmtTime(c.created_at)}</div>
      </td>
      <td>
        <span className="row">
          <span className="mono small">{c.id}</span>
          <CopyButton text={c.id} />
        </span>
      </td>
      <td className="wrap">
        <div className="row-wrap">
          {c.scopes.length ? (
            c.scopes.map((s) => (
              <span key={s} className="badge badge-outline mono">
                {s}
              </span>
            ))
          ) : (
            <span className="faint small">none</span>
          )}
        </div>
      </td>
      <td className="small">
        {c.workspace_ids.length ? (
          c.workspace_ids.map((w) => ws[w] ?? w).join(", ")
        ) : (
          <span className="muted">All</span>
        )}
      </td>
      <td>{c.active ? <span className="badge badge-ok">Active</span> : <span className="badge">Inactive</span>}</td>
      <td>
        <div className="row" style={{ gap: 2 }}>
          <Button
            size="sm"
            variant="ghost"
            icon={<Pencil size={14} />}
            onClick={() => onEdit(c)}
            title="Edit"
            aria-label="Edit"
          />
          <Button
            size="sm"
            variant="ghost"
            icon={<RefreshCw size={14} />}
            onClick={() => onRotate(c)}
            title="Rotate secret"
            aria-label="Rotate secret"
          />
          <Button size="sm" variant="ghost" busy={toggle.busy} onClick={toggle.submit}>
            {c.active ? "Deactivate" : "Activate"}
          </Button>
        </div>
      </td>
    </tr>
  );
}

/** A new or rotated client's credentials, shown once, with the curl call that gets a token. */
function CredentialsOnce({ secret, onClose }: { secret: ClientCredentials; onClose: () => void }): ReactElement {
  return (
    <SecretOnce
      title={`Credentials for ${secret.name}`}
      values={[
        { label: "Client ID", value: secret.client_id },
        { label: "Client secret", value: secret.client_secret },
      ]}
      onClose={onClose}
    >
      <div className="field">
        <label>Get a token</label>
        <pre className="copy-line" style={{ display: "block" }}>
          {`curl -X POST ${window.location.origin}/v1/oauth/token \\\n  -d grant_type=client_credentials \\\n  -d client_id=${secret.client_id} \\\n  -d client_secret=<secret>`}
        </pre>
      </div>
    </SecretOnce>
  );
}
