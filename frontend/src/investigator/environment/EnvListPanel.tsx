// One of the Environment page's lists (subnets, services, trusts, baselines) as a table.
import type { ReactElement } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@shared/ui/Button";
import { Empty } from "@shared/ui/Empty";
import type { System } from "@shared/types";
import { BandDot } from "../systems/BandDot";
import { useSystemPanel } from "../systems/context";
import { FIELDS, HINT, SINGULAR, spaceLabel, type FieldDef, type ListKind } from "./fields";
import type { EnvRow } from "./types";

export interface EnvListPanelProps {
  kind: ListKind;
  rows: EnvRow[];
  /** The workspace's systems, to name the systems a row points to. */
  systems: System[];
  /** Edit a row, or (null) add one. */
  onEdit: (row: EnvRow | null) => void;
  onDelete: (row: EnvRow) => void;
}

/** A list's hint, its "Add" button, and its rows; a row opens its form. */
export function EnvListPanel({ kind, rows, systems, onEdit, onDelete }: EnvListPanelProps): ReactElement {
  const sysName = (id: string) => systems.find((s) => s.id === id)?.label || "(merged or removed)";
  return (
    <>
      <div className="panel-head">
        <span className="muted small grow">{HINT[kind] || ""}</span>
        <Button size="sm" variant="primary" icon={<Plus size={14} />} onClick={() => onEdit(null)}>
          Add {SINGULAR[kind]}
        </Button>
      </div>
      {rows.length ? (
        <div className="table-scroll">
          <table className="table">
            <thead>
              <tr>
                {FIELDS[kind].map((f) => (
                  <th key={f.key}>{f.label}</th>
                ))}
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="clickable" onClick={() => onEdit(r)}>
                  {FIELDS[kind].map((f) => (
                    <td key={f.key} className={cellClass(f)}>
                      <EnvCell f={f} r={r} sysName={sysName} />
                    </td>
                  ))}
                  <td>
                    <button
                      className="icon-x"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDelete(r);
                      }}
                      aria-label="Delete"
                    >
                      <Trash2 size={13} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty title={`No ${kind} yet`} />
      )}
    </>
  );
}

function SpaceBadge({ band }: { band: string }): ReactElement {
  return (
    <span className={`badge band-${band}`}>
      <BandDot band={band} size={7} /> {spaceLabel(band)}
    </span>
  );
}

function cellClass(f: FieldDef): string {
  if (f.mono) return "mono";
  return f.type === "textarea" ? "env-text" : "";
}

/** A cell's content: a badge for a space, a link to the system for a system, the text otherwise. */
function EnvCell({ f, r, sysName }: { f: FieldDef; r: EnvRow; sysName: (id: string) => string }): ReactElement | null {
  const panel = useSystemPanel();
  const value = r[f.key];
  if (f.type === "band") return typeof value === "string" ? <SpaceBadge band={value} /> : null;
  if (f.type !== "system") return <>{value}</>;
  if (typeof value !== "string" || !value) return null;
  return (
    <button
      type="button"
      className="linklike"
      onClick={(e) => {
        e.stopPropagation();
        panel.open(value);
      }}
    >
      {sysName(value)}
    </button>
  );
}
