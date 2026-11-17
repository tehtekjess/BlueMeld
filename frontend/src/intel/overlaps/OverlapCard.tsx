import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import { MessageSquarePlus } from "lucide-react";
import { useLabels } from "@shared/auth";
import { typeLabel } from "@shared/observables/labels";
import { Button } from "@shared/ui/Button";
import { cx } from "@shared/ui/cx";
import type { Overlap } from "@shared/types";

interface OverlapCardProps {
  o: Overlap;
  onPassOn: () => void;
}

/** One value seen in several workspaces, with the boards it is on in each. */
export function OverlapCard({ o, onPassOn }: OverlapCardProps): ReactElement {
  const labels = useLabels();
  return (
    <article className={cx("panel overlap", o.ioc && "ioc")}>
      <div className="panel-head">
        <div className="row-wrap grow" style={{ gap: 8 }}>
          <span className="badge">{typeLabel(o.type)}</span>
          <b className="mono">{o.value}</b>
          {o.ioc && <span className="badge badge-danger">IOC</span>}
          <span className="muted small">
            in {o.workspaces.length} {labels.workspaces.toLowerCase() || "workspaces"}
          </span>
        </div>
        <Button size="sm" icon={<MessageSquarePlus size={13} />} onClick={onPassOn}>
          Post a note to these boards
        </Button>
      </div>
      <div className="overlap-ws">
        {o.workspaces.map((w) => (
          <div key={w.id} className="overlap-col">
            <div className="section-title">{w.name}</div>
            <ul className="plain-list">
              {w.investigations.map((i) => (
                <li key={i.id} className="small">
                  <Link to={`/b/${i.id}`}>
                    #{i.number} {i.title}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </article>
  );
}
