import { useRef, useState, type ReactElement } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Plus, Shuffle } from "lucide-react";
import { api } from "@shared/api";
import { useLabels } from "@shared/auth";
import { ATTRIBUTION_LABEL } from "@shared/format";
import { toast } from "@shared/toast";
import { AutoTextarea } from "@shared/ui/AutoTextarea";
import { Button } from "@shared/ui/Button";
import { Field, useFieldLabelId } from "@shared/ui/Field";
import { Modal } from "@shared/ui/Modal";
import { useSubmit } from "@shared/ui/useSubmit";
import { ActorBadge } from "@shared/ttp/ActorBadge";
import { TtpKey } from "@shared/ttp/TtpKey";
import type { ActorRef, AttributionConfidence, ReattributeResult, ThreatActor, TTPStatus } from "@shared/types";
import { ik } from "../keys";
import { ActorSelect } from "./ActorSelect";
import { useIsLead } from "./hooks";

/** What the dialog needs about each report it moves. */
export interface ReattributeTarget {
  id: string;
  key: string;
  status: TTPStatus;
  threat_actor: ActorRef | null | undefined;
}

interface Plan {
  tone: "ok" | "warn" | "skip";
  text: string;
}

const IN_PLACE = new Set<TTPStatus>(["draft", "returned", "submitted", "intel_review", "external_review"]);
const CONFIDENCES = ["suspected", "likely", "confirmed", "unknown"] as const;
type NewActorKind = "cluster" | "named";
/** The id of the "Move to" control: the catalog picker, or the new actor's name while creating one. */
const TARGET_ID = "reattr-actor";

/** An actor the dialog created on an earlier try. */
interface CreatedActor {
  name: string;
  kind: NewActorKind;
  id: string;
}

/** What will happen to one report, before the Intel cell commits to it. */
function planFor(t: ReattributeTarget, isLead: boolean, targetId: string, mgmt: string): Plan {
  if (t.status === "withdrawn") return { tone: "skip", text: "Skipped: withdrawn reports keep their attribution" };
  if (targetId && t.threat_actor?.id === targetId) return { tone: "skip", text: "Already attributed to this actor" };
  if (IN_PLACE.has(t.status))
    return {
      tone: "ok",
      text:
        t.status === "draft" || t.status === "returned"
          ? "Changes in place; the team sees your decision on their board"
          : "Changes in place; the review continues",
    };
  if (!isLead) return { tone: "skip", text: `Skipped: ${mgmt} has it, so only the lead can re-attribute it` };
  return {
    tone: "warn",
    text:
      t.status === "accepted"
        ? `A new version goes to ${mgmt} for a decision; until then the accepted version stays with the current actor`
        : `A new version replaces the one waiting for ${mgmt}`,
  };
}

const plural = (n: number) => (n === 1 ? "" : "s");

/** The toast after a move: how many moved, how many became new versions, how many were skipped. */
function movedText(results: ReattributeResult[], actorName: string, mgmt: string): string {
  const done = results.filter((r) => r.outcome === "updated" || r.outcome === "new_version").length;
  const versions = results.filter((r) => r.outcome === "new_version").length;
  const skipped = results.filter((r) => r.outcome === "skipped").length;
  return (
    `${done} report${plural(done)} moved to ${actorName}` +
    (versions ? `; ${versions} new version${plural(versions)} for ${mgmt}` : "") +
    (skipped ? `; ${skipped} skipped` : "")
  );
}

interface ReattributeDialogProps {
  reports: ReattributeTarget[];
  onClose: () => void;
  onDone?: (results: ReattributeResult[], actor: ThreatActor) => void;
}

/** Move one or more TTP reports to another threat actor (the Intel cell's final attribution).
 * Reports under review change in place; reports Management has get a new version to decide on;
 * the team never has to resubmit. */
export function ReattributeDialog({ reports, onClose, onDone }: ReattributeDialogProps): ReactElement {
  const labels = useLabels();
  const isLead = useIsLead();
  const qc = useQueryClient();
  const [actorId, setActorId] = useState("");
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [newKind, setNewKind] = useState<NewActorKind>("cluster");
  const [confidence, setConfidence] = useState<AttributionConfidence>("suspected");
  const [rationale, setRationale] = useState("");
  const newActorId = useActorCreator();
  const current = new Set(reports.map((r) => r.threat_actor?.id).filter(Boolean) as string[]);
  // a new actor is no report's actor yet: plan against it, not against the catalog pick it replaced
  const targetId = creating ? "" : actorId;
  const plans = reports.map((r) => ({ r, plan: planFor(r, isLead, targetId, labels.management || "Management") }));
  const moving = plans.filter((p) => p.plan.tone !== "skip").length;
  const hasTarget = creating ? newName.trim().length > 1 : !!actorId;
  const ready = hasTarget && rationale.trim().length > 0 && moving > 0;

  const { submit, busy } = useSubmit(
    async () => {
      const target = creating ? await newActorId(newName.trim(), newKind) : actorId;
      const out = await api.post<{ threat_actor: ThreatActor; results: ReattributeResult[] }>(
        "/intel/ttp-reports/reattribute",
        {
          ttp_report_ids: reports.map((r) => r.id),
          threat_actor_id: target,
          attribution_confidence: confidence,
          rationale: rationale.trim(),
        },
      );
      toast(movedText(out.results, out.threat_actor.name, labels.management));
      void qc.invalidateQueries({ queryKey: ik.all });
      onDone?.(out.results, out.threat_actor);
      onClose();
    },
    { ready },
  );
  const single = reports.length === 1 ? reports[0] : undefined;

  return (
    <Modal
      wide
      title={
        <span className="row" style={{ gap: 8 }}>
          <Shuffle size={16} /> Re-attribute {single ? single.key : `${reports.length} reports`}
        </span>
      }
      onClose={onClose}
      footer={
        <>
          <span className="muted small grow">
            The team keeps its work; the move is recorded on their board and in the report's history.
          </span>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon={<Shuffle size={14} />} busy={busy} disabled={!ready} onClick={submit}>
            Move {moving || ""} to {targetLabel(creating, newName)}
          </Button>
        </>
      }
    >
      <div className="col" style={{ gap: 12 }}>
        <Field
          label="Move to"
          htmlFor={TARGET_ID}
          hint="Catalog actors only: curate a team's proposal before moving reports to it."
        >
          {creating ? (
            <NewActorFields
              name={newName}
              kind={newKind}
              onName={setNewName}
              onKind={setNewKind}
              onCancel={() => setCreating(false)}
            />
          ) : (
            <CatalogPicker value={actorId} onChange={setActorId} current={current} onNew={() => setCreating(true)} />
          )}
        </Field>
        <Field label="Attribution confidence">
          <ConfidenceSelect value={confidence} onChange={setConfidence} />
        </Field>
        <Field
          label="Why"
          hint={`Required. It becomes the attribution rationale and, for reports ${labels.management} has, the new version's change note.`}
        >
          <AutoTextarea
            value={rationale}
            onChange={(e) => setRationale(e.target.value)}
            minRows={3}
            placeholder="Different infrastructure, tooling, or timing from the other reports…"
          />
        </Field>
        <PlanList plans={plans} />
      </div>
    </Modal>
  );
}

/** Creates the new actor, or reuses the one an earlier try created with the same name and kind: a move tried
 * again after failing then resumes with the move instead of posting the actor again (409). Resolves to its id. */
function useActorCreator(): (name: string, kind: NewActorKind) => Promise<string> {
  const created = useRef<CreatedActor | null>(null);
  return async (name, kind) => {
    const done = created.current;
    if (done?.name === name && done.kind === kind) return done.id;
    const actor = await api.post<ThreatActor>("/threat-actors", { name, kind });
    created.current = { name, kind, id: actor.id };
    return actor.id;
  };
}

/** What the submit button says it moves the reports to. */
function targetLabel(creating: boolean, newName: string): string {
  if (!creating) return "this actor";
  return newName.trim() || "the new actor";
}

interface CatalogPickerProps {
  value: string;
  onChange: (actorId: string) => void;
  /** The actors the reports are attributed to now; with exactly one, it is left out. */
  current: Set<string>;
  onNew: () => void;
}

function CatalogPicker({ value, onChange, current, onNew }: CatalogPickerProps): ReactElement {
  return (
    <div className="row-wrap" style={{ gap: 8 }}>
      <div className="grow">
        <ActorSelect
          id={TARGET_ID}
          value={value}
          onChange={onChange}
          includeProposed={false}
          exclude={current.size === 1 ? [...current][0] : undefined}
        />
      </div>
      <Button size="sm" icon={<Plus size={13} />} onClick={onNew}>
        New actor
      </Button>
    </div>
  );
}

function ConfidenceSelect({
  value,
  onChange,
}: {
  value: AttributionConfidence;
  onChange: (c: AttributionConfidence) => void;
}): ReactElement {
  const labelId = useFieldLabelId();
  return (
    <select
      className="select"
      value={value}
      onChange={(e) => onChange(e.target.value as AttributionConfidence)}
      aria-labelledby={labelId}
    >
      {CONFIDENCES.map((c) => (
        <option key={c} value={c}>
          {ATTRIBUTION_LABEL[c]}
        </option>
      ))}
    </select>
  );
}

interface NewActorFieldsProps {
  name: string;
  kind: NewActorKind;
  onName: (name: string) => void;
  onKind: (kind: NewActorKind) => void;
  onCancel: () => void;
}

function NewActorFields({ name, kind, onName, onKind, onCancel }: NewActorFieldsProps): ReactElement {
  return (
    <div className="row-wrap" style={{ gap: 8 }}>
      <input
        id={TARGET_ID}
        className="input grow"
        value={name}
        onChange={(e) => onName(e.target.value)}
        placeholder="Name, e.g. GHOST FINCH"
        autoFocus
      />
      <select
        className="select"
        value={kind}
        onChange={(e) => onKind(e.target.value as NewActorKind)}
        aria-label="Kind"
      >
        <option value="cluster">Activity cluster</option>
        <option value="named">Named actor</option>
      </select>
      <Button size="sm" variant="ghost" onClick={onCancel}>
        Pick from the catalog
      </Button>
    </div>
  );
}

function PlanList({ plans }: { plans: { r: ReattributeTarget; plan: Plan }[] }): ReactElement {
  return (
    <div>
      <div className="section-title">What happens</div>
      <ul className="reattr-plan">
        {plans.map(({ r, plan }) => (
          <li key={r.id} className={`tone-${plan.tone}`}>
            <TtpKey k={r.key} />
            <ActorBadge actor={r.threat_actor ?? null} size="sm" />
            <ArrowRight size={13} className="faint" />
            <span className="small">{plan.text}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
