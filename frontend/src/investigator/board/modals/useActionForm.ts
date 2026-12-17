// The action request form's draft and its submit.
import { useState } from "react";
import { api } from "@shared/api";
import { identifiesSystem } from "@shared/observables/labels";
import { toast, toastError } from "@shared/toast";
import type { ActionType } from "@shared/types";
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

/** The kinds besides the taxonomy's that are typed or picked as a system is: a URL by its host, and a range. */
const PICKED_AS_SYSTEM: ReadonlySet<string> = new Set(["", "url", "subnet"]);

/** Where an action's target is looked for first: among the board's observables when it is a kind that names no
 * system (an account, a file), so a lockout isn't aimed at a machine by default. */
function targetKindOf(action: ActionType | undefined): TargetKind {
  const kind = action?.target_kind ?? "";
  return PICKED_AS_SYSTEM.has(kind) || identifiesSystem(kind) ? "system" : "observable";
}

/** The draft with another action: its target is looked for where that action's is, unless one is chosen already. */
function withAction(d: ActionDraft, typeId: string, action: ActionType | undefined): ActionDraft {
  const chosen = !!d.system || !!d.obsId;
  return { ...d, typeId, targetKind: chosen ? d.targetKind : targetKindOf(action) };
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
  /** Choose the action, by id. */
  pick: (typeId: string) => void;
  busy: boolean;
  /** An action type and a target are chosen. */
  ready: boolean;
  /** Raise the request; on success `onSaved` then `onClose`, on failure a toast. */
  submit: () => Promise<void>;
}

export function useActionForm(
  invId: string,
  preset: ActionPreset | undefined,
  { types, onSaved, onClose }: { types: readonly ActionType[]; onSaved: () => void; onClose: () => void },
): ActionFormState {
  const [draft, setDraft] = useState<ActionDraft>(() => initialDraft(preset));
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<ActionDraft>): void => setDraft((x) => ({ ...x, ...p }));
  const pick = (typeId: string): void => {
    const action = types.find((t) => t.id === typeId);
    setDraft((x) => withAction(x, typeId, action));
  };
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
  return { draft, set, pick, busy, ready: !!draft.typeId && hasTarget, submit };
}
