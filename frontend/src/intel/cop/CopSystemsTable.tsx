import type { ReactElement } from "react";
import { Pencil, Trash2, Unlink } from "lucide-react";
import { Button } from "@shared/ui/Button";
import { DeviceIcon } from "@shared/map/DeviceIcon";
import { deviceOf } from "@shared/map/devices";
import { SystemPill } from "@shared/board/SystemPill";
import type { CopSystem } from "@shared/types";

/** A team system linked to a COP system. */
export interface LinkedSystem {
  system_id: string;
  label: string;
  workspace_name: string;
}

interface CopSystemsTableProps {
  rows: CopSystem[];
  onEdit: (s: CopSystem) => void;
  onRetire: (s: CopSystem) => void;
  onUnlink: (l: LinkedSystem) => void;
}

/** The COP systems, with their linked team systems and the edit, retire and unlink buttons. */
export function CopSystemsTable({ rows, onEdit, onRetire, onUnlink }: CopSystemsTableProps): ReactElement {
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>System</th>
            <th>Device</th>
            <th>Role</th>
            <th>Layer</th>
            <th>Identifiers</th>
            <th>Linked team systems</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((s) => (
            <SystemRow key={s.id} s={s} onEdit={onEdit} onRetire={onRetire} onUnlink={onUnlink} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

interface SystemRowProps {
  s: CopSystem;
  onEdit: (s: CopSystem) => void;
  onRetire: (s: CopSystem) => void;
  onUnlink: (l: LinkedSystem) => void;
}

function SystemRow({ s, onEdit, onRetire, onUnlink }: SystemRowProps): ReactElement {
  return (
    <tr>
      <td className="nowrap">
        <SystemPill s={s} />
        {s.zone && <div className="muted tiny">{s.zone}</div>}
      </td>
      <td className="small nowrap">
        <span className="row" style={{ gap: 6 }}>
          <DeviceIcon device={deviceOf(s)} size={14} /> {deviceOf(s).label}
        </span>
        {s.kind !== "host" && <div className="muted tiny">{s.kind.replace("_", " ")}</div>}
      </td>
      <td className="small">
        {s.role || <span className="faint">—</span>}
        {s.criticality && <div className="muted tiny">{s.criticality}</div>}
      </td>
      <td className="small nowrap">
        {s.layer === "red_infra" ? "red infra" : s.layer}
        <div className="muted tiny">{s.source}</div>
      </td>
      <td className="mono small">{s.identifiers.map((i) => i.value).join(", ") || <span className="faint">—</span>}</td>
      <td className="small">
        <LinkedSystems linked={s.linked} onUnlink={onUnlink} />
      </td>
      <td>
        <div className="row" style={{ justifyContent: "flex-end" }}>
          <Button size="sm" icon={<Pencil size={13} />} aria-label={`Edit ${s.label}`} onClick={() => onEdit(s)} />
          <Button
            size="sm"
            variant="ghost"
            icon={<Trash2 size={13} />}
            aria-label={`Retire ${s.label}`}
            title="Retire"
            onClick={() => onRetire(s)}
          />
        </div>
      </td>
    </tr>
  );
}

function LinkedSystems({
  linked,
  onUnlink,
}: {
  linked: CopSystem["linked"];
  onUnlink: (l: LinkedSystem) => void;
}): ReactElement {
  if (!linked.length) return <span className="faint">none</span>;
  return (
    <>
      {linked.map((l) => (
        <div key={l.system_id} className="row" style={{ gap: 4 }}>
          <span className="ellipsis">
            {l.label} <span className="muted">· {l.workspace_name}</span>
          </span>
          <Button
            size="sm"
            variant="ghost"
            icon={<Unlink size={12} />}
            aria-label={`Unlink ${l.label} (${l.workspace_name})`}
            title="Unlink"
            onClick={() => onUnlink(l)}
          />
        </div>
      ))}
    </>
  );
}
