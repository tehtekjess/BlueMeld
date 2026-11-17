import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import { EVENT_KIND_LABEL, plural } from "@shared/format";
import type { ClickedLine } from "@shared/map/NetworkCanvas";
import type { Investigation, MapNode } from "@shared/types";
import { Modal } from "@shared/ui/Modal";

interface EventLineInvestigationsProps {
  wsId: string;
  line: ClickedLine;
  invs: readonly Investigation[];
  nodes: ReadonlyMap<string, MapNode>;
  onClose: () => void;
}

/** An events line between two systems can come from several investigations: pick one. A line merged between collapsed
 * subnets is titled with the places it joins as drawn, since its own ends are only those of one of its lines. */
export function EventLineInvestigations({
  wsId,
  line,
  invs,
  nodes,
  onClose,
}: EventLineInvestigationsProps): ReactElement {
  const byId = new Map(invs.map((i) => [i.id, i]));
  const [a, b] = line.ends ?? [
    line.from ? nodes.get(line.from)?.label : "?",
    line.to ? nodes.get(line.to)?.label : "?",
  ];
  return (
    <Modal title={`${a} → ${b}`} onClose={onClose}>
      <div className="small muted" style={{ marginBottom: 8 }}>
        {plural((line.count ?? 0) || 1, "event")}: {(line.kinds ?? []).map((k) => EVENT_KIND_LABEL[k] || k).join(", ")}
      </div>
      <ul className="sys-list">
        {(line.investigations ?? []).map((id) => {
          const i = byId.get(id);
          return (
            <li key={id}>
              <Link to={`/w/${wsId}/i/${id}`} onClick={onClose}>
                {i ? (
                  <>
                    <span className="mono muted">#{i.number}</span> {i.title}
                  </>
                ) : (
                  "Open the board"
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </Modal>
  );
}
