import type { ReactElement } from "react";
import { Pencil } from "lucide-react";
import { Button } from "@shared/ui/Button";
import { cx } from "@shared/ui/cx";
import type { QueryLike } from "@shared/ui/QueryState";
import { QueryView } from "@shared/ui/QueryView";
import { DeviceIcon } from "@shared/map/DeviceIcon";
import { deviceOf } from "@shared/map/devices";
import { SystemPill } from "@shared/board/SystemPill";
import type { CopSystem, MapNode } from "@shared/types";
import { identifierValues } from "./mapNodes";

interface PickedSystemProps {
  node: MapNode;
  /** The COP systems, to find the one behind the node. */
  systems: QueryLike<CopSystem[]>;
  onEdit: (system: CopSystem) => void;
}

/** The COP map's side panel for the system clicked on the canvas. */
export function PickedSystem({ node, systems, onEdit }: PickedSystemProps): ReactElement {
  return (
    <div className="col" style={{ gap: 8 }}>
      <div className="row-wrap">
        <SystemPill s={node} />
        <span className="badge">{node.layer === "red_infra" ? "red infrastructure" : "baseline"}</span>
        {node.state && node.state !== "untouched" && (
          <span className={cx("badge", node.state === "contained" ? "badge-ok" : "badge-danger")}>{node.state}</span>
        )}
      </div>
      <NodeFacts node={node} />
      <div>
        <div className="section-title">Identifiers</div>
        <div className="mono small">{identifierValues(node).join(", ") || "—"}</div>
      </div>
      <QueryView query={systems} errorTitle="Could not load the COP systems">
        {(all) => <LinkedSystems system={all.find((s) => s.id === node.id)} onEdit={onEdit} />}
      </QueryView>
    </div>
  );
}

interface LinkedSystemsProps {
  /** The COP system behind the node; none when the COP systems list doesn't have it. */
  system: CopSystem | undefined;
  onEdit: (system: CopSystem) => void;
}

/** The team systems linked to the picked system, and its Edit button. */
function LinkedSystems({ system, onEdit }: LinkedSystemsProps): ReactElement {
  return (
    <>
      <div>
        <div className="section-title">Linked team systems</div>
        {system?.linked.length ? (
          <ul className="plain-list">
            {system.linked.map((l) => (
              <li key={l.system_id} className="small">
                {l.label} <span className="muted">· {l.workspace_name}</span>
              </li>
            ))}
          </ul>
        ) : (
          <div className="muted small">Not linked to any team system.</div>
        )}
      </div>
      {system && (
        <Button size="sm" icon={<Pencil size={13} />} onClick={() => onEdit(system)}>
          Edit
        </Button>
      )}
    </>
  );
}

function NodeFacts({ node }: { node: MapNode }): ReactElement {
  const device = deviceOf(node);
  return (
    <dl className="kv">
      <dt>Device</dt>
      <dd className="row" style={{ gap: 6 }}>
        <DeviceIcon device={device} size={14} /> {device.label}
      </dd>
      <dt>Kind</dt>
      <dd>{node.kind.replace("_", " ")}</dd>
      <Fact label="Role" value={node.role} />
      <Fact label="Owner" value={node.owner} />
      <Fact label="Criticality" value={node.criticality} />
      <Fact label="Zone" value={node.zone} />
    </dl>
  );
}

/** A term and its value, when there is a value. */
function Fact({ label, value }: { label: string; value: string | undefined }): ReactElement | null {
  if (!value) return null;
  return (
    <>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </>
  );
}
