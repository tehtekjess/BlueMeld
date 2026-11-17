// The details form in a system's drawer: name, kind, device, space, subnet, role, owner,
// criticality, and notes, saved together.
import type { ReactElement, ReactNode } from "react";
import { Lock } from "lucide-react";
import { api } from "@shared/api";
import { AutoTextarea } from "@shared/ui/AutoTextarea";
import { Button } from "@shared/ui/Button";
import { Field } from "@shared/ui/Field";
import { QueryState, queryFailed } from "@shared/ui/QueryState";
import { Seg } from "@shared/ui/Seg";
import { useExclusiveSubmit } from "@shared/ui/useSubmit";
import { toast } from "@shared/toast";
import { ago } from "@shared/format";
import { DeviceSelect } from "@shared/map/DeviceSelect";
import type { Band, System, SystemHub } from "@shared/types";
import { useInvalidateSystems, useSubnets } from "../data";
import { SYSTEM_KIND_LABEL, SYSTEM_KINDS } from "./kinds";
import { useSystemDraft, type SystemDraft } from "./useSystemDraft";

const BAND_OPTIONS: { value: Band; label: string }[] = [
  { value: "red", label: "Red" },
  { value: "grey", label: "Grey" },
  { value: "blue", label: "Blue" },
];
/** The rows the notes box grows between. */
const NOTES_MIN_ROWS = 2;
const NOTES_MAX_ROWS = 10;

export interface SystemDetailsFormProps {
  wsId: string;
  s: SystemHub;
}

/** The system's editable details, with Save and Reset once something changed. */
export function SystemDetailsForm({ wsId, s }: SystemDetailsFormProps): ReactElement {
  const invalidate = useInvalidateSystems(wsId);
  const { draft: d, setDraft: setD, base, changed } = useSystemDraft(s);
  // Save and "Make it automatic" run one at a time, each until the system has reloaded: a second click
  // would send it again
  const { running, run } = useExclusiveSubmit<"save" | "unlock">();

  const save = (): Promise<void> =>
    run("save", async () => {
      const body: Record<string, string | null> = {};
      for (const k of changed) body[k] = k === "subnet_id" ? d[k] || null : d[k];
      await api.patch(`/systems/${s.id}`, body);
      toast("Saved");
      await invalidate();
    });
  /** Back to automatic: the subnets and addresses decide the space again. */
  const unlockBand = (): Promise<void> =>
    run("unlock", async () => {
      const out = await api.patch<System>(`/systems/${s.id}`, { band_locked: false });
      toast(`${s.label} follows the subnets again: ${out.band} space`);
      await invalidate();
    });

  return (
    <section>
      <div className="section-title">Details</div>
      <div className="sys-form">
        <IdentityFields d={d} setD={setD} />
        <Field
          label="Space"
          hint={<SpaceHint s={s} d={d} busy={running !== null} onUnlock={() => void unlockBand()} />}
        >
          <Seg<Band> value={d.band} onChange={(b) => setD({ ...d, band: b })} options={BAND_OPTIONS} />
        </Field>
        <SubnetField wsId={wsId} d={d} setD={setD} />
        <DescriptionFields d={d} setD={setD} />
      </div>
      {changed.length > 0 && (
        <div className="row" style={{ gap: 6, marginTop: 8 }}>
          <span className="grow small muted">
            {changed.includes("band") ? "Setting the space by hand locks it." : "Unsaved changes"}
          </span>
          <Button size="sm" onClick={() => setD(base)}>
            Reset
          </Button>
          <Button
            size="sm"
            variant="primary"
            busy={running === "save"}
            onClick={() => void save()}
            disabled={!d.label.trim() || running !== null}
          >
            Save
          </Button>
        </div>
      )}
      <div className="small faint" style={{ marginTop: 6 }}>
        Added by {s.source || "someone"}
        {s.first_seen && <> · first seen {ago(s.first_seen)}</>}
      </div>
    </section>
  );
}

interface DraftFieldsProps {
  d: SystemDraft;
  setD: (d: SystemDraft) => void;
}

function SpaceHint({
  s,
  d,
  busy,
  onUnlock,
}: {
  s: SystemHub;
  d: SystemDraft;
  /** A save is in flight: "Make it automatic" waits for it. */
  busy: boolean;
  onUnlock: () => void;
}): ReactNode {
  if (!s.band_locked) return "Follows the subnets and addresses until you set it here.";
  return (
    <>
      <Lock size={10} /> Set by hand: stays put when subnets change.{" "}
      {d.band === s.band && (
        <button type="button" className="linklike" disabled={busy} onClick={onUnlock}>
          Make it automatic
        </button>
      )}
    </>
  );
}

function IdentityFields({ d, setD }: DraftFieldsProps): ReactElement {
  return (
    <>
      <Field label="Name">
        <input className="input" value={d.label} onChange={(e) => setD({ ...d, label: e.target.value })} />
      </Field>
      <Field label="Kind">
        <select className="select" value={d.kind} onChange={(e) => setD({ ...d, kind: e.target.value })}>
          {SYSTEM_KINDS.map((k) => (
            <option key={k} value={k}>
              {SYSTEM_KIND_LABEL[k]}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Device" hint="What the map draws. Automatic reads the role and name.">
        <DeviceSelect value={d.device_type} subject={d} onChange={(v) => setD({ ...d, device_type: v })} />
      </Field>
    </>
  );
}

function SubnetField({ wsId, d, setD }: DraftFieldsProps & { wsId: string }): ReactElement {
  const subnets = useSubnets(wsId);
  return (
    <Field label="Subnet">
      {/* without the subnets, "(none)" would read as the system having no subnet */}
      {queryFailed(subnets) ? (
        <QueryState query={subnets} errorTitle="Could not load the subnets" />
      ) : (
        <select
          className="select"
          value={d.subnet_id || ""}
          onChange={(e) => setD({ ...d, subnet_id: e.target.value || null })}
        >
          <option value="">(none)</option>
          {(subnets.data ?? []).map((n) => (
            <option key={n.id} value={n.id}>
              {n.name ? `${n.name} · ` : ""}
              {n.cidr}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

function DescriptionFields({ d, setD }: DraftFieldsProps): ReactElement {
  return (
    <>
      <Field label="Role">
        <input
          className="input"
          value={d.role}
          onChange={(e) => setD({ ...d, role: e.target.value })}
          placeholder="e.g. Domain controller"
        />
      </Field>
      <Field label="Owner">
        <input className="input" value={d.owner} onChange={(e) => setD({ ...d, owner: e.target.value })} />
      </Field>
      <Field label="Criticality">
        <input
          className="input"
          value={d.criticality}
          onChange={(e) => setD({ ...d, criticality: e.target.value })}
          placeholder="low, medium, high"
        />
      </Field>
      <div className="sys-form-wide">
        <Field label="Notes">
          <AutoTextarea
            minRows={NOTES_MIN_ROWS}
            maxRows={NOTES_MAX_ROWS}
            value={d.notes}
            onChange={(e) => setD({ ...d, notes: e.target.value })}
          />
        </Field>
      </div>
    </>
  );
}
