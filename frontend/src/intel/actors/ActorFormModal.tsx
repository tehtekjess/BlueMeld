import { useState, type ReactElement } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { errorDetail, errorText, HTTP_STATUS } from "@shared/api";
import { toast, toastError } from "@shared/toast";
import { AutoTextarea } from "@shared/ui/AutoTextarea";
import { Button } from "@shared/ui/Button";
import { Field } from "@shared/ui/Field";
import { Modal } from "@shared/ui/Modal";
import type { ThreatActor } from "@shared/types";
import { ik } from "../keys";
import { saveActor, type ActorBody } from "./data";

interface ActorForm {
  name: string;
  kind: string;
  /** Comma-separated, as typed. */
  aliases: string;
  description: string;
  group: string;
}

const NEW_ACTOR: ActorForm = { name: "", kind: "cluster", aliases: "", description: "", group: "" };

function formFrom(actor: ThreatActor | undefined): ActorForm {
  if (!actor) return NEW_ACTOR;
  return {
    name: actor.name || "",
    kind: actor.kind,
    aliases: actor.aliases.join(", "),
    description: actor.description || "",
    group: actor.attack_group_id || "",
  };
}

function bodyFrom(f: ActorForm, isDefault: boolean): ActorBody {
  const body: ActorBody = {
    aliases: f.aliases
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean),
    description: f.description,
    attack_group_id: f.group.trim() || null,
  };
  if (!isDefault) {
    body.name = f.name.trim();
    body.kind = f.kind;
  }
  return body;
}

/** A 409 naming an existing actor means a duplicate: say so, and point to the existing one. */
function showSaveError(e: unknown): void {
  if (errorDetail(e, HTTP_STATUS.conflict)?.actor_id)
    toast(`${errorText(e)}. Open it instead of creating a duplicate.`, { error: true });
  else toastError(e);
}

interface ActorFormModalProps {
  /** The actor to edit; a new one is created when absent. */
  actor?: ThreatActor;
  onClose: () => void;
  onSaved?: (a: ThreatActor) => void;
}

/** Create (POST /threat-actors) or edit (PATCH /threat-actors/{id}) an actor. */
export function ActorFormModal({ actor, onClose, onSaved }: ActorFormModalProps): ReactElement {
  const qc = useQueryClient();
  const [f, setF] = useState(() => formFrom(actor));
  const [busy, setBusy] = useState(false);
  const isDefault = !!actor?.is_default;
  const submit = async () => {
    setBusy(true);
    const body = bodyFrom(f, isDefault);
    try {
      const a = await saveActor(actor, body);
      toast(actor ? "Actor updated" : `${a.name} added to the catalog`);
      void qc.invalidateQueries({ queryKey: ik.all });
      onSaved?.(a);
      onClose();
    } catch (e) {
      showSaveError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={actor ? `Edit ${actor.name}` : "New threat actor"}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={busy} disabled={!isDefault && !f.name.trim()} onClick={submit}>
            {actor ? "Save" : "Add to catalog"}
          </Button>
        </>
      }
    >
      <ActorFields f={f} onChange={(patch) => setF((x) => ({ ...x, ...patch }))} isDefault={isDefault} />
    </Modal>
  );
}

interface ActorFieldsProps {
  f: ActorForm;
  onChange: (patch: Partial<ActorForm>) => void;
  /** The default actor keeps its name and kind. */
  isDefault: boolean;
}

function ActorFields({ f, onChange, isDefault }: ActorFieldsProps): ReactElement {
  return (
    <>
      <Field label="Name" hint={isDefault ? "The default actor keeps its name." : undefined}>
        <input
          className="input"
          value={f.name}
          onChange={(e) => onChange({ name: e.target.value })}
          disabled={isDefault}
          autoFocus
        />
      </Field>
      <Field label="Kind">
        {isDefault ? (
          <input className="input" value="unknown (default)" disabled />
        ) : (
          <select className="select" value={f.kind} onChange={(e) => onChange({ kind: e.target.value })}>
            <option value="named">Named actor (a known group)</option>
            <option value="cluster">Activity cluster (tracked, not yet named)</option>
          </select>
        )}
      </Field>
      <Field label="Aliases" hint="Comma-separated">
        <input className="input" value={f.aliases} onChange={(e) => onChange({ aliases: e.target.value })} />
      </Field>
      <Field label="ATT&CK group ID" hint="e.g. G0016, when the actor maps to a known group">
        <input
          className="input mono"
          value={f.group}
          onChange={(e) => onChange({ group: e.target.value })}
          placeholder="G0000"
        />
      </Field>
      <Field label="Description">
        <AutoTextarea value={f.description} onChange={(e) => onChange({ description: e.target.value })} minRows={3} />
      </Field>
    </>
  );
}
