import { useId, useState, type ReactElement } from "react";
import { api } from "@shared/api";
import { typeLabel } from "@shared/observables/labels";
import { toast, toastError } from "@shared/toast";
import { Button } from "@shared/ui/Button";
import { Field } from "@shared/ui/Field";
import { Modal } from "@shared/ui/Modal";
import { DeviceSelect } from "@shared/map/DeviceSelect";
import type { CopSystem } from "@shared/types";
import { SYSTEM_KINDS } from "./constants";
import { useRefreshCop } from "./data";
import { IdentifierEditor } from "./IdentifierEditor";
import { formFrom, systemBody, type CopSystemForm, type IdentifierDraft } from "./systemForm";

interface CopSystemModalProps {
  /** The system to edit; null adds a new one. */
  system: CopSystem | null;
  onClose: () => void;
}

/** Add a COP system (POST /cop/systems) or edit one (PATCH /cop/systems/{id}). Identifiers are
 * only added: existing ones stay. */
export function CopSystemModal({ system, onClose }: CopSystemModalProps): ReactElement {
  const refresh = useRefreshCop();
  const [f, setF] = useState<CopSystemForm>(() => formFrom(system));
  const [idents, setIdents] = useState<IdentifierDraft[]>(system ? [] : [{ type: "host", value: "" }]);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof CopSystemForm, v: string) => setF((x) => ({ ...x, [k]: v }));
  const submit = async () => {
    setBusy(true);
    const body = systemBody(f, idents);
    try {
      if (system) await api.patch(`/cop/systems/${system.id}`, body);
      else await api.post("/cop/systems", body);
      toast(system ? "COP system updated" : "COP system added");
      refresh();
      onClose();
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      wide
      title={system ? `Edit ${system.label}` : "New COP system"}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            busy={busy}
            disabled={!f.label.trim() && !idents.some((i) => i.value.trim())}
            onClick={submit}
          >
            {system ? "Save" : "Add"}
          </Button>
        </>
      }
    >
      <SystemFields f={f} set={set} />
      <Field
        label="Identifiers"
        hint={
          system
            ? "Add identifiers; existing ones stay. An identifier names at most one COP system."
            : "Hostname, IP, domain, MAC: how teams' systems are matched to this one."
        }
      >
        {system && system.identifiers.length > 0 && (
          <div className="mono small" style={{ marginBottom: 6 }}>
            {system.identifiers.map((i) => `${typeLabel(i.type)}: ${i.value}`).join(" · ")}
          </div>
        )}
        <IdentifierEditor value={idents} onChange={setIdents} />
      </Field>
    </Modal>
  );
}

interface SystemFieldsProps {
  f: CopSystemForm;
  set: (k: keyof CopSystemForm, v: string) => void;
}

function SystemFields({ f, set }: SystemFieldsProps): ReactElement {
  const deviceId = useId();
  return (
    <div className="cop-form">
      <Field label="Label">
        <input className="input" value={f.label} onChange={(e) => set("label", e.target.value)} autoFocus />
      </Field>
      <Field label="Kind">
        <select className="select" value={f.kind} onChange={(e) => set("kind", e.target.value)}>
          {SYSTEM_KINDS.map((k) => (
            <option key={k} value={k}>
              {k.replace("_", " ")}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Device" hint="What the map draws." htmlFor={deviceId}>
        <DeviceSelect id={deviceId} value={f.device_type} subject={f} onChange={(v) => set("device_type", v)} />
      </Field>
      <Field label="Band">
        <select className="select" value={f.band} onChange={(e) => set("band", e.target.value)}>
          <option value="blue">Blue (defended)</option>
          <option value="grey">Grey (third party)</option>
          <option value="red">Red (adversary)</option>
        </select>
      </Field>
      <Field label="Layer">
        <select className="select" value={f.layer} onChange={(e) => set("layer", e.target.value)}>
          <option value="baseline">Baseline</option>
          <option value="red_infra">Red infrastructure</option>
        </select>
      </Field>
      <Field label="Role">
        <input
          className="input"
          value={f.role}
          onChange={(e) => set("role", e.target.value)}
          placeholder="Domain controller"
        />
      </Field>
      <Field label="Owner">
        <input className="input" value={f.owner} onChange={(e) => set("owner", e.target.value)} />
      </Field>
      <Field label="Criticality">
        <input
          className="input"
          value={f.criticality}
          onChange={(e) => set("criticality", e.target.value)}
          placeholder="critical, high, …"
        />
      </Field>
      <Field label="Zone">
        <input className="input" value={f.zone} onChange={(e) => set("zone", e.target.value)} />
      </Field>
    </div>
  );
}
