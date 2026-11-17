// The action request form's draft and its submit.
import { useState } from "react";
import { api } from "@shared/api";
import { toast, toastError } from "@shared/toast";
import type { EndpointValue } from "../forms/endpoints";

/** What an action request starts from: a remediation, a TTP report, or a system. */
export interface ActionPreset {
  target_system?: EndpointValue;
  target_observable_id?: string;
  remediation_id?: string;
  justification?: string;
  evidence_ids?: string[];
  ttp_report_id?: string;
}

export type TargetKind = "system" | "observable";
export type Urgency = "routine" | "urgent";

export interface ActionDraft {
  typeId: string;
  targetKind: TargetKind;
  system: EndpointValue;
  obsId: string;
  scope: string;
  justification: string;
  urgency: Urgency;
  evidenceIds: string[];
}

const EMPTY_DRAFT: Readonly<ActionDraft> = {
  typeId: "",
  targetKind: "system",
  system: null,
  obsId: "",
  scope: "",
  justification: "",
  urgency: "routine",
  evidenceIds: [],
};

function initialDraft(preset: ActionPreset | undefined): ActionDraft {
  if (!preset) return { ...EMPTY_DRAFT };
  return {
    ...EMPTY_DRAFT,
    targetKind: preset.target_observable_id ? "observable" : "system",
    system: preset.target_system ?? null,
    obsId: preset.target_observable_id || "",
    justification: preset.justification || "",
    evidenceIds: preset.evidence_ids ?? [],
  };
}

/** The target's part of the request body: an observable, an existing system, or a typed name. */
function targetBody(d: ActionDraft): Record<string, unknown> {
  if (d.targetKind === "observable") return { target_observable_id: d.obsId };
  if (d.system && "system_id" in d.system) return { target_system_id: d.system.system_id };
  return { target: d.system?.value || "" };
}

export interface ActionFormState {
  draft: ActionDraft;
  set: (p: Partial<ActionDraft>) => void;
  busy: boolean;
  /** An action type and a target are chosen. */
  ready: boolean;
  /** Raise the request; on success `onSaved` then `onClose`, on failure a toast. */
  submit: () => Promise<void>;
}

export function useActionForm(
  invId: string,
  preset: ActionPreset | undefined,
  { onSaved, onClose }: { onSaved: () => void; onClose: () => void },
): ActionFormState {
  const [draft, setDraft] = useState<ActionDraft>(() => initialDraft(preset));
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<ActionDraft>): void => setDraft((x) => ({ ...x, ...p }));
  const hasTarget = draft.targetKind === "system" ? !!draft.system : !!draft.obsId;

  const submit = async (): Promise<void> => {
    setBusy(true);
    try {
      await api.post(`/investigations/${invId}/action-requests`, {
        action_type_id: draft.typeId,
        ...targetBody(draft),
        scope: draft.scope,
        justification: draft.justification,
        urgency: draft.urgency,
        evidence_ids: draft.evidenceIds,
        remediation_id: preset?.remediation_id,
        ttp_report_id: preset?.ttp_report_id,
      });
      toast(draft.urgency === "urgent" ? "Urgent request raised; the reviewers are paged" : "Action request raised");
      onSaved();
      onClose();
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return { draft, set, busy, ready: !!draft.typeId && hasTarget, submit };
}
