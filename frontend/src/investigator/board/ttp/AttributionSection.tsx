// The team's attribution on a TTP report: the threat actor (or a proposed new one), how sure the
// team is, and why.
import { useState, type ReactElement } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, errorDetail, HTTP_STATUS } from "@shared/api";
import { Button } from "@shared/ui/Button";
import { Field, useFieldLabelId } from "@shared/ui/Field";
import { QueryView } from "@shared/ui/QueryView";
import { useLatestChoice } from "@shared/ui/useLatestSave";
import { useSubmit } from "@shared/ui/useSubmit";
import { ATTRIBUTION_LABEL } from "@shared/format";
import type { ThreatActor, TTPReport } from "@shared/types";
import { qk, useThreatActors } from "../../data";
import { AutoText } from "../common/AutoText";
import { useBoardCtx } from "../ctx";
import type { FormCalls } from "./formCalls";

/** The actor select's option that opens the proposal form instead of picking an actor. */
const PROPOSE_NEW = "__new";

interface SectionProps {
  t: TTPReport;
  calls: FormCalls;
}

/** Create a proposed actor. When the name exists already (curated, or proposed by someone), the
 * server answers 409 with that actor's id, and the report uses it instead. */
async function proposeActor(body: { name: string; kind: string; workspace_id: string }): Promise<{
  id: string;
  existing: boolean;
}> {
  try {
    const created = await api.post<{ id: string; name: string }>("/threat-actors", body);
    return { id: created.id, existing: false };
  } catch (e) {
    const existing = errorDetail(e, HTTP_STATUS.conflict)?.actor_id;
    if (typeof existing !== "string" || !existing) throw e;
    return { id: existing, existing: true };
  }
}

interface Proposal {
  proposing: boolean;
  setProposing: (on: boolean) => void;
  name: string;
  setName: (n: string) => void;
  kind: string;
  setKind: (k: string) => void;
  /** Propose the named actor: once at a time, and never without a name (Enter and Propose share it). */
  propose: () => Promise<void>;
  busy: boolean;
}

/** A new actor the team proposes for the report; the Intel cell curates it. */
function useActorProposal({ t, calls }: SectionProps): Proposal {
  const b = useBoardCtx();
  const qc = useQueryClient();
  const actors = useThreatActors();
  const [proposing, setProposing] = useState(false);
  const [name, setName] = useState("");
  const [kind, setKind] = useState("cluster");
  const { submit: propose, busy } = useSubmit(
    () => {
      const trimmed = name.trim();
      let reused: string | null = null; // the name of the existing actor that was used instead
      return calls.call(
        async () => {
          const actor = await proposeActor({ name: trimmed, kind, workspace_id: b.wsId });
          if (actor.existing) reused = (actors.data ?? []).find((a) => a.id === actor.id)?.name || trimmed;
          await api.patch(`/ttp-reports/${t.id}`, { threat_actor_id: actor.id });
          void qc.invalidateQueries({ queryKey: qk.actors });
          setProposing(false);
          setName("");
        },
        () =>
          reused
            ? `Using existing actor ${reused}`
            : `Proposed ${trimmed}; the ${b.labels.intel_cell || "Intel cell"} curates it`,
      );
    },
    { ready: !!name.trim() },
  );
  return { proposing, setProposing, name, setName, kind, setKind, propose, busy };
}

function ProposeActor({ p }: { p: Proposal }): ReactElement {
  return (
    <div className="col" style={{ gap: 6 }}>
      <input
        className="input"
        autoFocus
        value={p.name}
        onChange={(e) => p.setName(e.target.value)}
        placeholder="Name or cluster label"
        onKeyDown={(e) => {
          if (e.key === "Enter") void p.propose();
        }}
      />
      <div className="row" style={{ gap: 6 }}>
        <select
          className="select input-sm"
          value={p.kind}
          onChange={(e) => p.setKind(e.target.value)}
          aria-label="Kind"
        >
          <option value="cluster">Activity cluster</option>
          <option value="named">Named actor</option>
        </select>
        <Button size="sm" variant="primary" busy={p.busy} disabled={!p.name.trim()} onClick={() => void p.propose()}>
          Propose
        </Button>
        <Button size="sm" variant="ghost" onClick={() => p.setProposing(false)}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

interface ActorSelectProps extends SectionProps {
  onPropose: () => void;
}

/** The workspace's actors (proposed ones marked), the report's own if it is not among them, and
 * "Propose a new actor…". A pick shows at once and saves one at a time, the last pick winning. */
function ActorSelect({ t, calls, onPropose, list }: ActorSelectProps & { list: ThreatActor[] }): ReactElement {
  const labelledBy = useFieldLabelId();
  const current = t.threat_actor;
  const actor = useLatestChoice(current?.id || "", (v: string) =>
    calls.call(() => calls.patch({ threat_actor_id: v || null })),
  );
  return (
    <select
      className="select"
      aria-labelledby={labelledBy}
      value={actor.value}
      onChange={(e) => {
        const v = e.target.value;
        if (v === PROPOSE_NEW) onPropose();
        else actor.choose(v);
      }}
    >
      {list.map((a) => (
        <option key={a.id} value={a.id}>
          {a.name}
          {a.curation === "proposed" ? " (proposed)" : ""}
        </option>
      ))}
      {current && !list.some((a) => a.id === current.id) && <option value={current.id}>{current.name}</option>}
      <option value={PROPOSE_NEW}>Propose a new actor…</option>
    </select>
  );
}

/** The actor select once the workspace's actors have loaded; why they didn't, with Try again. */
function ActorPicker(props: ActorSelectProps): ReactElement {
  return (
    <QueryView
      query={useThreatActors()}
      errorTitle="Could not load the threat actors"
      loadingLabel="Loading the threat actors…"
    >
      {(list) => <ActorSelect {...props} list={list} />}
    </QueryView>
  );
}

/** How sure the team is of the actor: a choice that shows at once and saves one at a time, the last
 * choice winning. */
function AttributionConfidence({ t, calls }: SectionProps): ReactElement {
  const labelledBy = useFieldLabelId();
  const confidence = useLatestChoice<string>(t.attribution_confidence, (v) =>
    calls.call(() => calls.patch({ attribution_confidence: v })),
  );
  return (
    <select
      className="select"
      aria-labelledby={labelledBy}
      value={confidence.value}
      onChange={(e) => confidence.choose(e.target.value)}
    >
      {Object.entries(ATTRIBUTION_LABEL).map(([k, v]) => (
        <option key={k} value={k}>
          {v}
        </option>
      ))}
    </select>
  );
}

export function AttributionSection({ t, calls }: SectionProps): ReactElement {
  const proposal = useActorProposal({ t, calls });
  return (
    <section className="tf-sec">
      <div className="tf-label">Attribution (the team's view)</div>
      <div className="form-grid" id="ttp-core-threat_actor_id">
        <Field label="Threat actor">
          {proposal.proposing ? (
            <ProposeActor p={proposal} />
          ) : (
            <ActorPicker t={t} calls={calls} onPropose={() => proposal.setProposing(true)} />
          )}
        </Field>
        <Field label="Attribution confidence">
          <AttributionConfidence t={t} calls={calls} />
        </Field>
        <div className="span-2">
          <AutoText
            value={t.attribution_rationale}
            onSave={(v) => calls.patch({ attribution_rationale: v })}
            onSaving={calls.track}
            rows={1}
            placeholder="Why this actor (optional): overlaps, infrastructure, tooling"
            ariaLabel="Attribution rationale"
          />
        </div>
      </div>
    </section>
  );
}
