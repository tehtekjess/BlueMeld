// Raise an action request against a system or one of the board's observables.
import type { ReactElement } from "react";
import { ShieldAlert } from "lucide-react";
import { useLabels } from "@shared/auth";
import type { ActionType } from "@shared/types";
import { AutoTextarea } from "@shared/ui/AutoTextarea";
import { Button } from "@shared/ui/Button";
import { Field } from "@shared/ui/Field";
import { Modal } from "@shared/ui/Modal";
import { QueryState, queryFailed, type QueryLike } from "@shared/ui/QueryState";
import { Seg } from "@shared/ui/Seg";
import { useActionTypes, useEvidence } from "../../data";
import { EvidenceField } from "../forms/EvidenceChecklist";
import { ActionTargetField } from "./ActionTargetField";
import { useActionForm, type ActionPreset, type Urgency } from "./useActionForm";

export type { ActionPreset } from "./useActionForm";

const URGENCIES: { value: Urgency; label: string }[] = [
  { value: "routine", label: "Routine" },
  { value: "urgent", label: "Urgent" },
];

interface ActionTypeFieldProps {
  types: QueryLike<ActionType[]>;
  value: string;
  onChange: (typeId: string) => void;
}

/** The Action select, with the catalog's enabled actions; why the catalog failed to load in its place. */
function ActionTypeField({ types, value, onChange }: ActionTypeFieldProps): ReactElement {
  return (
    <Field label="Action">
      {queryFailed(types) ? (
        <QueryState query={types} errorTitle="Could not load the action catalog" />
      ) : (
        <select className="select" value={value} onChange={(e) => onChange(e.target.value)} autoFocus>
          <option value="">Choose from the catalog…</option>
          {(types.data ?? [])
            .filter((a) => a.enabled)
            .map((a) => (
              <option key={a.id} value={a.id}>
                {a.label} ({a.platform})
              </option>
            ))}
        </select>
      )}
    </Field>
  );
}

export interface ActionFormProps {
  invId: string;
  wsId: string;
  preset?: ActionPreset;
  onClose: () => void;
  onSaved: () => void;
}

/** Raise an action request. The target is a system or one of the board's observables. */
export function ActionForm({ invId, wsId, preset, onClose, onSaved }: ActionFormProps): ReactElement {
  const types = useActionTypes();
  const labels = useLabels();
  const evidence = useEvidence(invId);
  const form = useActionForm(invId, preset, { types: types.data ?? [], onSaved, onClose });
  const { draft: d, set, busy, ready, submit } = form;
  const t = (types.data ?? []).find((x) => x.id === d.typeId);
  const urgent = d.urgency === "urgent";
  return (
    <Modal
      title="Request action"
      onClose={onClose}
      wide
      footer={
        <>
          <span className="grow muted small">
            {labels.intel_cell} endorses, {labels.management} approves, {t ? t.executor_group : labels.gold} executes.
            The board stays open throughout.
          </span>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant={urgent ? "danger" : "primary"}
            icon={<ShieldAlert size={14} />}
            busy={busy}
            disabled={!ready}
            onClick={submit}
          >
            Raise {urgent ? "urgent " : ""}request
          </Button>
        </>
      }
    >
      <div className="form-grid">
        <ActionTypeField types={types} value={d.typeId} onChange={form.pick} />
        <Field label="Urgency">
          <Seg value={d.urgency} onChange={(v) => set({ urgency: v })} options={URGENCIES} />
        </Field>
        <ActionTargetField invId={invId} wsId={wsId} draft={d} onChange={set} expects={t?.target_kind} />
        <Field label="Scope">
          <input
            className="input"
            value={d.scope}
            onChange={(e) => set({ scope: e.target.value })}
            placeholder="e.g. perimeter firewall, all egress; 24 hours"
          />
        </Field>
        <div />
        <div className="span-2">
          <Field label="Justification">
            <AutoTextarea
              minRows={3}
              value={d.justification}
              onChange={(e) => set({ justification: e.target.value })}
              placeholder="What the evidence shows and what the action will stop"
            />
          </Field>
        </div>
        <EvidenceField evidence={evidence} selected={d.evidenceIds} onChange={(ids) => set({ evidenceIds: ids })} />
      </div>
    </Modal>
  );
}
