import type { ReactElement } from "react";
import { X } from "lucide-react";
import { actorColor, fmtUtc, tacticLabel } from "@shared/format";
import type { MapLine } from "@shared/types";
import { Tlp } from "@shared/ui/Tlp";

interface CopLineDetailProps {
  line: MapLine;
  /** The label of a system on the map ("unknown system" when it is not there), or null for no system. */
  nodeLabel: (id: string | null) => string | null;
  onClose: () => void;
}

/** The technique behind a clicked line: technique, tactic, actor, systems, first seen, TLP. */
export function CopLineDetail({ line, nodeLabel, onClose }: CopLineDetailProps): ReactElement {
  const from = nodeLabel(line.from);
  return (
    <div className="mg-cop-detail panel" role="dialog" aria-label="Technique">
      <div className="row">
        <b className="grow">
          <span className="mono">{line.attack_id}</span> {line.technique_name}
        </b>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close">
          <X size={14} />
        </button>
      </div>
      {line.tactic && <div className="small muted">{tacticLabel(line.tactic)}</div>}
      {line.actor && (
        <div className="row small">
          <span className="actor-dot" style={{ background: actorColor(line.actor.id, line.actor.is_default) }} />{" "}
          {line.actor.name}
        </div>
      )}
      <div className="small">
        {from ? `${from} → ` : ""}
        {nodeLabel(line.to) || "unknown target"}
        {line.affected?.length ? ` · also ${line.affected.map((x) => nodeLabel(x)).join(", ")}` : ""}
      </div>
      <div className="row-wrap small muted">
        {line.first_seen && <span>{fmtUtc(line.first_seen, "minute")}</span>}
        <Tlp tlp={line.tlp} />
      </div>
    </div>
  );
}
