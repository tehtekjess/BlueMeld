// Split a system: move some of its identifiers (and the events that name them) to a new system.
import { useState, type ReactElement } from "react";
import { Scissors } from "lucide-react";
import { api } from "@shared/api";
import { Button } from "@shared/ui/Button";
import { Field } from "@shared/ui/Field";
import { Modal } from "@shared/ui/Modal";
import { toast, toastError } from "@shared/toast";
import { plural } from "@shared/format";
import { obsLabel } from "@shared/observables/labels";
import type { System, SystemHub } from "@shared/types";
import { useInvalidateSystems } from "../data";
import { useSystemPanel } from "./context";

export interface SplitSystemProps {
  wsId: string;
  s: SystemHub;
  onClose: () => void;
}

/** Pick the identifiers that belong to another machine and name the new system. */
export function SplitSystem({ wsId, s, onClose }: SplitSystemProps): ReactElement {
  const invalidate = useInvalidateSystems(wsId);
  const panel = useSystemPanel();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const first = s.identifiers.find((i) => picked.has(i.observable_id));
  const go = async () => {
    setBusy(true);
    try {
      const r = await api.post<{ original: System; new: System }>(`/systems/${s.id}/split`, {
        observable_ids: [...picked],
        label: label.trim() || undefined,
      });
      toast(`${r.new.label} is now a separate system`);
      void invalidate();
      onClose();
      panel.open(r.new.id);
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  const toggle = (id: string, on: boolean) => {
    const n = new Set(picked);
    if (on) n.add(id);
    else n.delete(id);
    setPicked(n);
  };
  return (
    <Modal
      title={`Split ${s.label}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            icon={<Scissors size={14} />}
            busy={busy}
            disabled={!picked.size || picked.size === s.identifiers.length}
            onClick={go}
          >
            Move {plural(picked.size, "identifier")} to a new system
          </Button>
        </>
      }
    >
      <p className="small muted" style={{ marginTop: 0 }}>
        Pick the identifiers that belong to a different machine. They move to a new system; events that name them
        follow.
      </p>
      <div className="col" style={{ gap: 4 }}>
        {s.identifiers.map((i) => (
          <label key={i.observable_id} className="check">
            <input
              type="checkbox"
              checked={picked.has(i.observable_id)}
              onChange={(e) => toggle(i.observable_id, e.target.checked)}
            />
            <span className="obs-pill-type">{obsLabel(i.type, i.subtype)}</span> <span className="mono">{i.value}</span>
          </label>
        ))}
      </div>
      <div style={{ marginTop: 12 }}>
        <Field label="Name of the new system">
          <input
            className="input"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder={first?.value || "defaults to the first identifier"}
          />
        </Field>
      </div>
    </Modal>
  );
}
