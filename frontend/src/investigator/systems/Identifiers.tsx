// A system's identifiers (hostnames, addresses, domains, MACs): list, add, remove, and merge
// with the system an added identifier already names.
import { useRef, useState, type ReactElement } from "react";
import { GitMerge, Plus, X } from "lucide-react";
import { api } from "@shared/api";
import { Button } from "@shared/ui/Button";
import { useSubmit } from "@shared/ui/useSubmit";
import { toast, toastError } from "@shared/toast";
import { invalidValue } from "@shared/observables/classify";
import { obsLabel } from "@shared/observables/labels";
import type { SystemHub, SystemIdentifier } from "@shared/types";
import { useInvalidateSystems } from "../data";
import { conflictOf, type IdentifierConflict } from "./conflict";
import { useSystemPanel } from "./context";
import { IdTypeSelect } from "./IdTypeSelect";
import { useGuessedType } from "./useGuessedType";

export interface IdentifiersProps {
  wsId: string;
  s: SystemHub;
}

/** The identifiers that make events land on this system, with an "add" row. */
export function Identifiers({ wsId, s }: IdentifiersProps): ReactElement {
  const invalidate = useInvalidateSystems(wsId);
  const [value, setValue] = useState("");
  const idType = useGuessedType("host", false);
  const [merging, setMerging] = useState(false);
  const [conflict, setConflict] = useState<IdentifierConflict | null>(null);
  // the box as typed now: a value sent leaves it only if nothing new was typed while it was sent
  const typed = useRef(value);
  typed.current = value;
  const clearIfStill = (sent: string): void => {
    if (typed.current !== sent) return;
    setValue("");
    idType.reset();
  };

  // Add and Enter share one add in flight, and the same check (a value)
  const { submit: add, busy: adding } = useSubmit(
    async () => {
      setConflict(null);
      // an IP that is no address is refused here, with the server's message, before anything is sent
      const problem = invalidValue(idType.type, value);
      if (problem) throw new Error(problem);
      const sent = value;
      try {
        await api.post(`/systems/${s.id}/identifiers`, { type: idType.type, value: value.trim() });
        clearIfStill(sent);
        await invalidate();
      } catch (e) {
        const c = conflictOf(e);
        if (!c) throw e;
        setConflict(c);
      }
    },
    // not while a merge runs: the value is still in the box, and Enter would send it again
    { ready: !!value.trim() && !merging },
  );
  // busy until the system reloads without it: a second click would be refused
  const { submit: remove, busy: removing } = useSubmit(async (oid: string) => {
    await api.del(`/systems/${s.id}/identifiers/${oid}`);
    await invalidate();
  });
  const busy = adding || merging;
  const mergeOther = async (c: IdentifierConflict) => {
    setMerging(true);
    const sent = value;
    try {
      await api.post(`/systems/${s.id}/merge`, { system_ids: [c.other.id] });
      toast(`${c.other.label} merged into ${s.label}`);
      setConflict(null);
      clearIfStill(sent);
      await invalidate();
    } catch (e) {
      toastError(e);
    } finally {
      setMerging(false);
    }
  };

  return (
    <section>
      <div className="section-title">Identifiers</div>
      <IdentifierList identifiers={s.identifiers} removing={removing} onRemove={(oid) => void remove(oid)} />
      <div className="row" style={{ gap: 6, marginTop: 6 }}>
        <IdTypeSelect value={idType.type} onChange={idType.pick} />
        <input
          className="input mono"
          placeholder="Add a name or address"
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            idType.guess(e.target.value);
            setConflict(null);
          }}
          onKeyDown={(e) => e.key === "Enter" && void add()}
          aria-label="Identifier value"
        />
        <Button size="sm" icon={<Plus size={13} />} busy={busy} disabled={!value.trim()} onClick={() => void add()}>
          Add
        </Button>
      </div>
      {conflict && (
        <MergeOffer conflict={conflict} busy={busy} onMerge={mergeOther} onCancel={() => setConflict(null)} />
      )}
    </section>
  );
}

function IdentifierList({
  identifiers,
  removing,
  onRemove,
}: {
  identifiers: SystemIdentifier[];
  /** A removal is in flight: the remove buttons wait for it. */
  removing: boolean;
  onRemove: (observableId: string) => void;
}): ReactElement {
  if (!identifiers.length)
    return (
      <div className="muted small">No identifiers yet: add a hostname or an address so events find this system.</div>
    );
  return (
    <ul className="sys-idents">
      {identifiers.map((i) => (
        <li key={i.observable_id}>
          <span className="obs-pill-type">{obsLabel(i.type, i.subtype)}</span>
          <span className="mono grow ellipsis" title={i.value}>
            {i.value}
          </span>
          {i.ioc === "yes" && <span className="obs-pill-ioc">IOC</span>}
          {i.ioc === "candidate" && <span className="badge badge-warn">IOC?</span>}
          <button
            type="button"
            className="icon-x"
            disabled={removing}
            onClick={() => onRemove(i.observable_id)}
            aria-label={`Remove ${i.value}`}
            title="Remove this identifier"
          >
            <X size={13} />
          </button>
        </li>
      ))}
    </ul>
  );
}

/** The added identifier already names another system: merge it in, open it, or cancel. */
function MergeOffer({
  conflict,
  busy,
  onMerge,
  onCancel,
}: {
  conflict: IdentifierConflict;
  busy: boolean;
  onMerge: (c: IdentifierConflict) => void;
  onCancel: () => void;
}): ReactElement {
  const panel = useSystemPanel();
  return (
    <div className="callout callout-warn" style={{ marginTop: 8 }}>
      <div className="col" style={{ gap: 6 }}>
        <div>
          <span className="mono">{conflict.value}</span> already identifies <b>{conflict.other.label}</b>. If they are
          the same machine, merge them.
        </div>
        <div className="row-wrap" style={{ gap: 6 }}>
          <Button
            size="sm"
            variant="primary"
            icon={<GitMerge size={13} />}
            busy={busy}
            onClick={() => onMerge(conflict)}
          >
            Merge {conflict.other.label} into this system
          </Button>
          <Button size="sm" onClick={() => panel.open(conflict.other.id)}>
            Open {conflict.other.label}
          </Button>
          <Button size="sm" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        </div>
      </div>
    </div>
  );
}
