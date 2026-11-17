// The Details section of a system's drawer: identifiers, the details form, the host, merged
// aliases, and merge / split.
import { useState, type ReactElement } from "react";
import { GitMerge, Scissors, Undo2 } from "lucide-react";
import { api } from "@shared/api";
import { Button } from "@shared/ui/Button";
import { Modal } from "@shared/ui/Modal";
import { toastError } from "@shared/toast";
import type { SystemHub } from "@shared/types";
import { useInvalidateSystems } from "../data";
import { Identifiers } from "./Identifiers";
import { MergeInto } from "./MergeInto";
import { RunsOnSection } from "./RunsOnSection";
import { SplitSystem } from "./SplitSystem";
import { SystemDetailsForm } from "./SystemDetailsForm";
import { SystemPicker } from "./SystemPicker";

/** A split needs identifiers for both systems. */
const MIN_SPLIT_IDENTIFIERS = 2;

type Dialog = null | "merge" | "split" | "host";

export interface SystemDetailsProps {
  wsId: string;
  s: SystemHub;
  /** Undo the merge of an alias into this system. */
  onUndo: (aliasId: string, label: string) => void;
  /** The alias whose merge is being undone, if any: every Undo merge waits for it. */
  undoing: string | null;
}

/** Set (or clear) the host a system runs on; settles once the system has reloaded. */
function useSetHost(wsId: string, systemId: string): (hostId: string | null) => Promise<void> {
  const invalidate = useInvalidateSystems(wsId);
  return async (hostId) => {
    try {
      await api.patch(`/systems/${systemId}`, { runs_on_id: hostId });
      await invalidate();
    } catch (e) {
      toastError(e);
    }
  };
}

/** Everything about the system that can be edited, and merge and split. */
export function SystemDetails({ wsId, s, onUndo, undoing }: SystemDetailsProps): ReactElement {
  const [dialog, setDialog] = useState<Dialog>(null);
  const setHost = useSetHost(wsId, s.id);
  const canSplit = s.identifiers.length >= MIN_SPLIT_IDENTIFIERS;
  return (
    <div className="stack-lg">
      <Identifiers wsId={wsId} s={s} />
      <SystemDetailsForm wsId={wsId} s={s} />
      <RunsOnSection wsId={wsId} s={s} onPickHost={() => setDialog("host")} onClear={() => setHost(null)} />
      {!!s.aliases?.length && <AliasesSection aliases={s.aliases} onUndo={onUndo} undoing={undoing} />}
      <section className="row-wrap" style={{ gap: 6 }}>
        <Button size="sm" icon={<GitMerge size={13} />} onClick={() => setDialog("merge")}>
          Merge into…
        </Button>
        <Button
          size="sm"
          icon={<Scissors size={13} />}
          onClick={() => setDialog("split")}
          disabled={!canSplit}
          title={canSplit ? "Move some identifiers to a new system" : "Split needs at least two identifiers"}
        >
          Split…
        </Button>
      </section>
      {dialog === "host" && (
        <Modal title={`What does ${s.label} run on?`} onClose={() => setDialog(null)}>
          <SystemPicker
            wsId={wsId}
            exclude={[s.id, ...s.guests.map((g) => g.id)]}
            selected={s.runs_on?.id}
            onPick={(h) => {
              setDialog(null);
              void setHost(h.id); // failures are shown by setHost
            }}
          />
        </Modal>
      )}
      {dialog === "merge" && <MergeInto wsId={wsId} s={s} onClose={() => setDialog(null)} />}
      {dialog === "split" && <SplitSystem wsId={wsId} s={s} onClose={() => setDialog(null)} />}
    </div>
  );
}

function AliasesSection({
  aliases,
  onUndo,
  undoing,
}: {
  aliases: { id: string; label: string }[];
  onUndo: (aliasId: string, label: string) => void;
  undoing: string | null;
}): ReactElement {
  return (
    <section>
      <div className="section-title">Merged into this system</div>
      <ul className="sys-list">
        {aliases.map((a) => (
          <li key={a.id}>
            <span className="grow">{a.label}</span>
            <Button
              size="sm"
              icon={<Undo2 size={13} />}
              busy={undoing === a.id}
              disabled={undoing !== null}
              onClick={() => onUndo(a.id, a.label)}
            >
              Undo merge
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
