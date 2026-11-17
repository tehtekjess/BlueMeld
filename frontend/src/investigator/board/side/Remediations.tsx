// Proposed remediations: context for the reports; an action request makes one move.
import { useRef, useState, type ReactElement } from "react";
import { useQuery } from "@tanstack/react-query";
import { Plus, X } from "lucide-react";
import { api } from "@shared/api";
import { Button } from "@shared/ui/Button";
import { QueryState } from "@shared/ui/QueryState";
import { useSubmit } from "@shared/ui/useSubmit";
import type { Band } from "@shared/types";
import { qk } from "../../data";
import { useBoardCtx } from "../ctx";
import type { EndpointValue } from "../forms/endpoints";
import { SystemPicker } from "../forms/SystemPicker";
import type { ActionPreset } from "../modals/ActionForm";

interface RemediationRow {
  id: string;
  text: string;
  target: string;
  target_system_id: string | null;
  target_system: { id: string; label: string; band: Band } | null;
}

/** The remediation's target as a picker value: its system, or its target typed as a host. */
function rowTarget(r: RemediationRow): EndpointValue {
  if (r.target_system)
    return { system_id: r.target_system.id, label: r.target_system.label, band: r.target_system.band };
  return r.target ? { type: "host", value: r.target } : null;
}

/** The target's name: the system's label, or the typed value. */
function targetName(target: NonNullable<EndpointValue>): string {
  return "system_id" in target ? target.label : target.value;
}

interface ItemProps {
  r: RemediationRow;
  onRequest: (p?: ActionPreset) => void;
}

function RemediationItem({ r, onRequest }: ItemProps): ReactElement {
  const b = useBoardCtx();
  const target = rowTarget(r);
  const remove = useSubmit(async () => {
    await api.del(`/remediations/${r.id}`);
    await b.changed();
  });
  return (
    <li>
      <div className="grow">
        {r.text}
        {target && <span className="muted small"> · {targetName(target)}</span>}
      </div>
      {b.perms.can_raise_action && (
        <button
          className="linklike tiny"
          onClick={() => onRequest({ remediation_id: r.id, justification: r.text, target_system: target })}
        >
          Request action
        </button>
      )}
      <button
        className="icon-x"
        aria-label="Remove remediation"
        disabled={remove.busy}
        onClick={() => void remove.submit()}
      >
        <X size={12} />
      </button>
    </li>
  );
}

interface FormProps {
  text: string;
  target: EndpointValue;
  onText: (text: string) => void;
  onTarget: (target: EndpointValue) => void;
  /** An add is in flight. */
  busy: boolean;
  /** Add the remediation (Enter and Add share it, so it is sent once and never blank). */
  onAdd: () => void;
  onClose: () => void;
}

function RemediationForm({ text, target, onText, onTarget, busy, onAdd, onClose }: FormProps): ReactElement {
  const b = useBoardCtx();
  return (
    <div className="col" style={{ gap: 6 }}>
      <input
        className="input input-sm"
        autoFocus
        value={text}
        onChange={(e) => onText(e.target.value)}
        placeholder="Proposed remediation (context for the reports)"
        onKeyDown={(e) => e.key === "Enter" && onAdd()}
      />
      <div className="row" style={{ gap: 6 }}>
        <div className="grow">
          <SystemPicker wsId={b.wsId} value={target} onChange={onTarget} placeholder="On which system (optional)" />
        </div>
        <Button size="sm" busy={busy} disabled={!text.trim()} onClick={onAdd} icon={<Plus size={13} />}>
          Add
        </Button>
        <Button size="sm" variant="ghost" onClick={onClose}>
          Close
        </Button>
      </div>
    </div>
  );
}

export interface RemediationsProps {
  /** Raise an action request from a remediation. */
  onRequest: (p?: ActionPreset) => void;
}

/** Proposed remediations are context; an action request makes one move. */
export function Remediations({ onRequest }: RemediationsProps): ReactElement {
  const b = useBoardCtx();
  const [text, setText] = useState("");
  const [target, setTarget] = useState<EndpointValue>(null);
  const [open, setOpen] = useState(false);
  // under the board key, so every board refresh reloads it
  const rems = useQuery({
    queryKey: [...qk.board(b.invId), "remediations"],
    queryFn: () => api.get<RemediationRow[]>(`/investigations/${b.invId}/remediations`),
  });
  const rows = rems.data ?? [];
  // the form as it is now: what was sent leaves it only if nothing new was typed or picked meanwhile
  const form = useRef({ text, target });
  form.current = { text, target };
  const { submit: add, busy } = useSubmit(
    async () => {
      const sent = { text, target };
      await api.post<{ id: string; text: string }>(`/investigations/${b.invId}/remediations`, {
        text,
        target: target ? targetName(target) : "",
        target_system_id: target && "system_id" in target ? target.system_id : null,
      });
      if (form.current.text === sent.text) setText("");
      if (form.current.target === sent.target) setTarget(null);
      await b.changed();
    },
    { ready: !!text.trim() },
  );
  return (
    <div className="col" style={{ gap: 6, marginTop: 8 }}>
      {/* only the failure: while loading, as when there are none, the list is not shown */}
      {rems.isError && <QueryState query={rems} errorTitle="Could not load the proposed remediations" />}
      {rows.length > 0 && (
        <ul className="r-rems">
          {rows.map((r) => (
            <RemediationItem key={r.id} r={r} onRequest={onRequest} />
          ))}
        </ul>
      )}
      {open ? (
        <RemediationForm
          text={text}
          target={target}
          onText={setText}
          onTarget={setTarget}
          busy={busy}
          onAdd={() => void add()}
          onClose={() => setOpen(false)}
        />
      ) : (
        <button className="linklike small" style={{ alignSelf: "flex-start" }} onClick={() => setOpen(true)}>
          + Propose a remediation
        </button>
      )}
    </div>
  );
}
