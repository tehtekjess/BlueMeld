// Merge a system into another: pick the other system, then which of the two to keep.
import { useState, type ReactElement } from "react";
import { Modal } from "@shared/ui/Modal";
import type { System, SystemHub } from "@shared/types";
import { useSystemPanel } from "./context";
import { MergeDialog } from "./MergeDialog";
import { SystemPicker } from "./SystemPicker";

export interface MergeIntoProps {
  wsId: string;
  s: SystemHub;
  onClose: () => void;
}

/** Pick the system `s` really is, then the merge dialog (which one survives). */
export function MergeInto({ wsId, s, onClose }: MergeIntoProps): ReactElement {
  const panel = useSystemPanel();
  const [target, setTarget] = useState<System | null>(null);
  if (target)
    return (
      <MergeDialog
        wsId={wsId}
        systems={[target, s]}
        survivor={target.id}
        onClose={onClose}
        onMerged={(id) => panel.open(id)}
      />
    );
  return (
    <Modal title={`Merge ${s.label} into…`} onClose={onClose}>
      <p className="small muted" style={{ marginTop: 0 }}>
        Pick the system {s.label} really is. You choose which one to keep next.
      </p>
      <SystemPicker wsId={wsId} exclude={[s.id]} onPick={setTarget} />
    </Modal>
  );
}
