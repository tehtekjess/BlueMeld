import { useState, type ReactElement } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "@shared/api";
import { useLabels } from "@shared/auth";
import { Button } from "@shared/ui/Button";
import { Field } from "@shared/ui/Field";
import { Modal } from "@shared/ui/Modal";
import { QueryView } from "@shared/ui/QueryView";
import { toast, toastError } from "@shared/toast";
import { keys, useOrg, useWorkspaces, type ApiClientRow } from "../data";
import { toggled } from "../sets";
import { scopeHints } from "./scopeHints";

/** A client's id and secret, shown once after it is created or its secret is rotated. */
export interface ClientCredentials {
  client_id: string;
  client_secret: string;
  name: string;
}

interface ClientModalProps {
  /** The client to edit, or null to create one. */
  client: ApiClientRow | null;
  onClose: () => void;
  onCreated: (r: ClientCredentials) => void;
}

const NO_CLIENT: Pick<ApiClientRow, "name" | "scopes" | "workspace_ids"> = { name: "", scopes: [], workspace_ids: [] };

/** Creates an API client (then hands its credentials to `onCreated`) or edits one. */
export function ClientModal({ client, onClose, onCreated }: ClientModalProps): ReactElement {
  const { data: org } = useOrg();
  const labels = useLabels();
  const qc = useQueryClient();
  const initial = client ?? NO_CLIENT;
  const [name, setName] = useState(initial.name);
  const [scopes, setScopes] = useState<Set<string>>(new Set(initial.scopes));
  const [restrict, setRestrict] = useState(initial.workspace_ids.length > 0);
  const [wsIds, setWsIds] = useState<Set<string>>(new Set(initial.workspace_ids));
  const [busy, setBusy] = useState(false);
  const hints = scopeHints(labels);
  const all = org?.options.scopes ?? Object.keys(hints);

  const save = async (): Promise<void> => {
    if (!name.trim()) {
      toast("A name is required", { error: true });
      return;
    }
    if (restrict && !wsIds.size) {
      toast("Pick at least one workspace, or allow all", { error: true });
      return;
    }
    const body = { name: name.trim(), scopes: [...scopes], workspace_ids: restrict ? [...wsIds] : [] };
    setBusy(true);
    try {
      if (client) {
        await api.patch(`/admin/api-clients/${client.id}`, body);
        toast("Client updated");
        onClose();
      } else {
        const r = await api.post<ClientCredentials>("/admin/api-clients", body);
        onCreated({ client_id: r.client_id, client_secret: r.client_secret, name: body.name });
      }
      void qc.invalidateQueries({ queryKey: keys.clients });
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={client ? `Edit ${client.name}` : "New API client"}
      onClose={onClose}
      wide
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={busy} onClick={save}>
            {client ? "Save" : "Create and show secret"}
          </Button>
        </>
      }
    >
      <Field label="Name" hint="e.g. Exercise scoring app, Fusion app, SIEM intake">
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <div className="field">
        <label>Scopes</label>
        <div className="col" style={{ gap: 4 }}>
          {all.map((s) => (
            <label key={s} className="check small">
              <input
                type="checkbox"
                checked={scopes.has(s)}
                onChange={(e) => setScopes(toggled(scopes, s, e.target.checked))}
              />
              <span className="mono">{s}</span>
              <span className="muted">{hints[s] ?? ""}</span>
            </label>
          ))}
        </div>
        <div className="hint">
          A fusion app needs the read scopes plus links:write and bulletins:draft. An external stage needs reports:read
          and reports:review.
        </div>
      </div>
      <WorkspaceScope restrict={restrict} onRestrict={setRestrict} selected={wsIds} onSelect={setWsIds} />
    </Modal>
  );
}

interface WorkspaceScopeProps {
  /** True when the client is limited to the `selected` workspaces; false for all of them. */
  restrict: boolean;
  onRestrict: (restrict: boolean) => void;
  selected: Set<string>;
  onSelect: (ids: Set<string>) => void;
}

function WorkspaceScope({ restrict, onRestrict, selected, onSelect }: WorkspaceScopeProps): ReactElement {
  const workspaces = useWorkspaces();
  const labels = useLabels();
  return (
    <div className="field">
      <label>Workspaces</label>
      <label className="check small">
        <input type="radio" checked={!restrict} onChange={() => onRestrict(false)} /> All workspaces
      </label>
      <label className="check small">
        <input type="radio" checked={restrict} onChange={() => onRestrict(true)} /> Only these:
      </label>
      {restrict && (
        <QueryView
          query={workspaces}
          errorTitle={`Could not load the ${(labels.workspaces || "workspaces").toLowerCase()}`}
        >
          {(rows) => (
            <div className="check-grid" style={{ paddingLeft: 22 }}>
              {rows.map((w) => (
                <label key={w.id}>
                  <input
                    type="checkbox"
                    checked={selected.has(w.id)}
                    onChange={(e) => onSelect(toggled(selected, w.id, e.target.checked))}
                  />
                  {w.name}
                </label>
              ))}
            </div>
          )}
        </QueryView>
      )}
    </div>
  );
}
