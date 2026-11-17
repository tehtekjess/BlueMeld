// The "new system" drawer: an identifier, a name, and what the system is.
import type { ReactElement, ReactNode } from "react";
import { AutoTextarea } from "@shared/ui/AutoTextarea";
import { Button } from "@shared/ui/Button";
import { Field, useFieldLabelId } from "@shared/ui/Field";
import { QueryState, queryFailed } from "@shared/ui/QueryState";
import { Seg } from "@shared/ui/Seg";
import { DeviceSelect } from "@shared/map/DeviceSelect";
import { useSystems } from "../data";
import { useSystemPanel, type SystemSeed } from "./context";
import { Drawer } from "./Drawer";
import { IdTypeSelect } from "./IdTypeSelect";
import { SYSTEM_KIND_LABEL, SYSTEM_KINDS } from "./kinds";
import { useNewSystem, type BandChoice, type NewSystemForm } from "./useNewSystem";

const BAND_CHOICES: { value: BandChoice; label: string }[] = [
  { value: "auto", label: "Automatic" },
  { value: "red", label: "Red" },
  { value: "grey", label: "Grey" },
  { value: "blue", label: "Blue" },
];
/** The rows the notes box starts with. */
const NOTES_MIN_ROWS = 2;

export interface NewSystemDrawerProps {
  wsId: string;
  /** What the form starts with (an identifier from an event, say). */
  seed: SystemSeed;
  onClose: () => void;
}

/** Add a system by hand; it opens in the panel once added. */
export function NewSystemDrawer({ wsId, seed, onClose }: NewSystemDrawerProps): ReactElement {
  const f = useNewSystem(wsId, seed);
  const v = f.fields;
  return (
    <Drawer label="New system" onClose={onClose} head={<h2 className="sys-title">New system</h2>}>
      <div className="col" style={{ gap: 12 }}>
        <IdentifierField f={f} />
        <Field label="Name" hint="Defaults to the identifier.">
          <input
            className="input"
            value={v.label}
            onChange={(e) => f.set("label", e.target.value)}
            placeholder={v.value || "e.g. WKS-FIN-07"}
          />
        </Field>
        <WhatItIsFields f={f} />
        <Field label="Role">
          <input
            className="input"
            value={v.role}
            onChange={(e) => f.set("role", e.target.value)}
            placeholder="e.g. C2 server, file server"
          />
        </Field>
        <HostField wsId={wsId} value={v.host} onChange={(id) => f.set("host", id)} />
        <Field label="Notes">
          <AutoTextarea minRows={NOTES_MIN_ROWS} value={v.notes} onChange={(e) => f.set("notes", e.target.value)} />
        </Field>
        <div className="row" style={{ gap: 6, justifyContent: "flex-end" }}>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={f.busy} disabled={f.empty} onClick={f.create}>
            Add system
          </Button>
        </div>
      </div>
    </Drawer>
  );
}

/** The identifier's type and value, as one group named by the Field's label. */
function IdentifierGroup({ children }: { children: ReactNode }): ReactElement {
  return (
    <div className="row" style={{ gap: 6 }} role="group" aria-labelledby={useFieldLabelId()}>
      {children}
    </div>
  );
}

/** The identifier (type and value), and the system it already names, if any. */
function IdentifierField({ f }: { f: NewSystemForm }): ReactElement {
  const panel = useSystemPanel();
  const { conflict } = f;
  return (
    <>
      <Field
        label="Identifier"
        hint="A hostname, IP address, domain, or MAC address. Events that name it land on this system."
      >
        <IdentifierGroup>
          <IdTypeSelect value={f.idType.type} onChange={f.idType.pick} />
          <input
            className="input mono"
            value={f.fields.value}
            onChange={(e) => f.changeValue(e.target.value)}
            aria-label="Identifier value"
            autoFocus
          />
        </IdentifierGroup>
      </Field>
      {conflict && (
        <div className="callout callout-warn">
          <div className="col" style={{ gap: 6 }}>
            <div>
              <span className="mono">{conflict.value}</span> already identifies <b>{conflict.other.label}</b>.
            </div>
            <div>
              <Button size="sm" onClick={() => panel.open(conflict.other.id)}>
                Open {conflict.other.label}
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/** Kind, device, and space. */
function WhatItIsFields({ f }: { f: NewSystemForm }): ReactElement {
  const v = f.fields;
  return (
    <>
      <Field label="Kind">
        <select className="select" value={v.kind} onChange={(e) => f.set("kind", e.target.value)}>
          {SYSTEM_KINDS.map((k) => (
            <option key={k} value={k}>
              {SYSTEM_KIND_LABEL[k]}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Device" hint="What the map draws.">
        <DeviceSelect
          value={v.device}
          subject={{ kind: v.kind, band: v.band === "auto" ? "blue" : v.band, role: v.role, label: v.label || v.value }}
          onChange={(d) => f.set("device", d)}
        />
      </Field>
      <Field
        label="Space"
        hint={
          v.band === "auto"
            ? "Worked out from your subnets and the address."
            : "Set by hand: stays put when subnets change."
        }
      >
        <Seg<BandChoice> value={v.band} onChange={(b) => f.set("band", b)} options={BAND_CHOICES} />
      </Field>
    </>
  );
}

/** The host picker: every system in the workspace, or why they could not be loaded (with Try again). */
function HostField({
  wsId,
  value,
  onChange,
}: {
  wsId: string;
  value: string;
  onChange: (id: string) => void;
}): ReactElement {
  const systems = useSystems(wsId);
  return (
    <Field label="Runs on (optional)">
      {queryFailed(systems) ? (
        <QueryState query={systems} errorTitle="Could not load the systems" />
      ) : (
        <select className="select" value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">—</option>
          {(systems.data ?? []).map((x) => (
            <option key={x.id} value={x.id}>
              {x.label}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}
