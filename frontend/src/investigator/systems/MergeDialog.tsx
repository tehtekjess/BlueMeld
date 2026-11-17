// Merge several systems that are one machine: pick the survivor; the others become its aliases.
import { useState, type ReactElement } from "react";
import { GitMerge } from "lucide-react";
import { api } from "@shared/api";
import { Button } from "@shared/ui/Button";
import { Modal } from "@shared/ui/Modal";
import { toast, toastError } from "@shared/toast";
import { useInvalidateSystems } from "../data";
import { BandDot } from "./BandDot";

export interface MergeDialogProps {
  wsId: string;
  /** The systems to merge; `band` is "red", "grey" or "blue". */
  systems: { id: string; label: string; band: string }[];
  /** The system picked to keep at first (the first one when not given). */
  survivor?: string;
  onClose: () => void;
  onMerged?: (survivorId: string) => void;
}

/** Pick which of several systems survives; the others become its aliases (undoable). */
export function MergeDialog({ wsId, systems, survivor: initial, onClose, onMerged }: MergeDialogProps): ReactElement {
  const [survivor, setSurvivor] = useState(initial || systems[0]?.id);
  const [busy, setBusy] = useState(false);
  const invalidate = useInvalidateSystems(wsId);
  const others = systems.filter((s) => s.id !== survivor);
  const merge = async () => {
    if (!survivor || !others.length) return;
    setBusy(true);
    try {
      await api.post(`/systems/${survivor}/merge`, { system_ids: others.map((s) => s.id) });
      const name = systems.find((s) => s.id === survivor)?.label;
      toast(`${others.map((s) => s.label).join(", ")} merged into ${name}`);
      void invalidate();
      onMerged?.(survivor);
      onClose();
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Merge systems"
      onClose={onClose}
      footer={
        <>
          <span className="grow muted small">You can undo this from the survivor's panel.</span>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon={<GitMerge size={14} />} busy={busy} disabled={!others.length} onClick={merge}>
            Merge {others.length} into {systems.find((s) => s.id === survivor)?.label || "…"}
          </Button>
        </>
      }
    >
      <p className="small muted" style={{ marginTop: 0 }}>
        These are one machine. Pick the one to keep: the others become its aliases, and their identifiers, events, and
        TTP reports point to it.
      </p>
      <div className="col" style={{ gap: 6 }} role="radiogroup" aria-label="System to keep">
        {systems.map((s) => (
          <label key={s.id} className={`merge-opt${survivor === s.id ? " active" : ""}`}>
            <input type="radio" name="survivor" checked={survivor === s.id} onChange={() => setSurvivor(s.id)} />
            <BandDot band={s.band} />
            <b className="grow ellipsis">{s.label}</b>
            {survivor === s.id ? (
              <span className="badge badge-accent">keep</span>
            ) : (
              <span className="badge badge-outline">alias</span>
            )}
          </label>
        ))}
      </div>
    </Modal>
  );
}
