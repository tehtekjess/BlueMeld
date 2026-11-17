// The action request's target: a system (picked or typed), or one of the board's observables.
import type { ReactElement } from "react";
import type { InvestigationObservable } from "@shared/types";
import { Field, useFieldLabelId } from "@shared/ui/Field";
import { QueryState, queryFailed, type QueryLike } from "@shared/ui/QueryState";
import { Seg } from "@shared/ui/Seg";
import { useObservables } from "../../data";
import { SystemPicker } from "../forms/SystemPicker";
import type { ActionDraft, TargetKind } from "./useActionForm";

const TARGET_KINDS: { value: TargetKind; label: string }[] = [
  { value: "system", label: "A system" },
  { value: "observable", label: "An observable" },
];

interface ObservableSelectProps {
  observables: QueryLike<InvestigationObservable[]>;
  value: string;
  onChange: (obsId: string) => void;
}

/** A select of the board's observables, named by the Field's label; why they failed to load in its place. */
function ObservableSelect({ observables, value, onChange }: ObservableSelectProps): ReactElement {
  const labelledBy = useFieldLabelId();
  if (queryFailed(observables))
    return <QueryState query={observables} errorTitle="Could not load the board's observables" />;
  return (
    <select
      className="select mono"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      aria-labelledby={labelledBy}
    >
      <option value="">Choose one of the board's observables…</option>
      {(observables.data ?? []).map((o) => (
        <option key={o.id} value={o.id}>
          {o.value} ({o.label || o.type})
        </option>
      ))}
    </select>
  );
}

export interface ActionTargetFieldProps {
  invId: string;
  wsId: string;
  draft: Pick<ActionDraft, "targetKind" | "system" | "obsId">;
  onChange: (p: Partial<ActionDraft>) => void;
  /** The kind of target the chosen action expects ("host", "address", …). */
  expects?: string;
}

export function ActionTargetField({ invId, wsId, draft, onChange, expects }: ActionTargetFieldProps): ReactElement {
  const observables = useObservables(invId);
  return (
    <div className="span-2">
      <Field label="Target" hint={expects ? `This action targets a ${expects}.` : undefined}>
        <Seg value={draft.targetKind} onChange={(v) => onChange({ targetKind: v })} options={TARGET_KINDS} />
        <div style={{ marginTop: 6 }}>
          {draft.targetKind === "system" ? (
            <SystemPicker wsId={wsId} value={draft.system} onChange={(v) => onChange({ system: v })} />
          ) : (
            <ObservableSelect observables={observables} value={draft.obsId} onChange={(obsId) => onChange({ obsId })} />
          )}
        </div>
      </Field>
    </div>
  );
}
