// Observables tab: what the team tagged, grouped by kind, with IOC flags and where else each
// value appears.
import { useMemo, useState, type ReactElement } from "react";
import { ClipboardPaste, Plus, Search } from "lucide-react";
import { api } from "@shared/api";
import { Button } from "@shared/ui/Button";
import { Empty } from "@shared/ui/Empty";
import { toast, toastError } from "@shared/toast";
import type { InvestigationObservable } from "@shared/types";
import { useEvidence, useObservables, useSystems } from "../../data";
import { canEdit, useBoardCtx } from "../ctx";
import { useOnReveal } from "../common/revealEvents";
import { groupObservables } from "./observableGroups";
import { ObservableRow, type ObservableCall } from "./ObservableRow";
import { queryStatus } from "./queryStatus";

function flagMessage(on: boolean, { fusion, intel }: { fusion: boolean; intel: string }): string {
  if (!on) return "IOC flag removed";
  return fusion ? `Flagged as an IOC candidate; the ${intel} confirms it` : "Flagged: it counts as an IOC now";
}

export interface ObservablesTabProps {
  /** Add an observable by value (the tag menu, anchored to the Add button). */
  onAdd: (anchor: HTMLElement) => void;
  /** Add findings: paste what a search or a tool found, and tag its values on the way in. */
  onFindings: () => void;
}

/** No observables yet: what they are, how to tag one, and Add findings for the team. */
function NoObservables({ onFindings }: Pick<ObservablesTabProps, "onFindings">): ReactElement {
  const b = useBoardCtx();
  const action = canEdit(b) && (
    <Button size="sm" variant="primary" icon={<ClipboardPaste size={13} />} onClick={onFindings}>
      Add findings
    </Button>
  );
  return (
    <Empty title="No observables yet" term="observable" action={action}>
      BlueMeld spots values in what you add and shows them as chips under each card. Click one, or select text and press
      I, to tag it. Add findings tags the values you pick as it saves.
    </Empty>
  );
}

export function ObservablesTab({ onAdd, onFindings }: ObservablesTabProps): ReactElement {
  const b = useBoardCtx();
  const obs = useObservables(b.invId);
  const evidence = useEvidence(b.invId);
  const systems = useSystems(b.wsId);
  const bands = useMemo(() => new Map((systems.data ?? []).map((s) => [s.id, s.band])), [systems.data]);
  const [q, setQ] = useState("");
  const [iocOnly, setIocOnly] = useState(false);
  const evIndex = useMemo(() => new Map((evidence.data ?? []).map((e, i) => [e.id, i + 1])), [evidence.data]);
  const evCard = useMemo(() => new Map((evidence.data ?? []).map((e) => [e.id, e.card_id])), [evidence.data]);
  const wording = {
    fusion: b.board.settings.ioc_mode === "fusion_confirms",
    intel: b.labels.intel_cell || "Intel cell",
  };
  const groups = useMemo(() => groupObservables(obs.data ?? [], { q, iocOnly }), [obs.data, q, iocOnly]);
  useOnReveal("observable", (id) => {
    const o = (obs.data ?? []).find((x) => x.id === id);
    if (o && !groupObservables([o], { q, iocOnly }).length) {
      // the filter hides the value a coach answer opens: show everything again, so it can be scrolled to
      setQ("");
      setIocOnly(false);
    }
  });

  const call: ObservableCall = async (fn, done) => {
    try {
      await fn();
      if (done) toast(done);
      await b.changed();
    } catch (e) {
      toastError(e);
    }
  };
  const flag = (o: InvestigationObservable, on: boolean): Promise<void> =>
    call(
      () => api.post(`/observables/${o.id}/ioc`, { action: on ? "flag" : "unflag", note: "" }),
      flagMessage(on, wording),
    );
  const status = queryStatus(obs, {
    errorTitle: "Could not load the observables",
    isEmpty: !(obs.data ?? []).length,
    empty: <NoObservables onFindings={onFindings} />,
  });
  return (
    <div className="pane-body">
      <div className="pane-toolbar">
        <div className="search-box grow">
          <Search size={14} />
          <input
            className="input input-sm"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Filter observables"
            aria-label="Filter observables"
          />
        </div>
        <label className="check small">
          <input type="checkbox" checked={iocOnly} onChange={(e) => setIocOnly(e.target.checked)} /> IOCs
        </label>
        {canEdit(b) && (
          <Button size="sm" icon={<Plus size={13} />} onClick={(e) => onAdd(e.currentTarget)} kbd="I">
            Add
          </Button>
        )}
      </div>
      {status ??
        groups.map(([g, list]) => (
          <section key={g} className="obs-group">
            <div className="section-title">
              {g} <span className="badge">{list.length}</span>
            </div>
            <ul className="obs-list">
              {list.map((o) => (
                <ObservableRow
                  key={o.id}
                  o={o}
                  call={call}
                  flag={flag}
                  wording={wording}
                  bands={bands}
                  evIndex={evIndex}
                  evCard={evCard}
                />
              ))}
            </ul>
          </section>
        ))}
    </div>
  );
}
