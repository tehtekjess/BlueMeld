import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import { Eye, Users } from "lucide-react";
import type { VersionDetail } from "@shared/types";

/** "Go deeper": the live investigations behind the version, and its threat actor. */
export function VersionPivots({ v }: { v: VersionDetail }): ReactElement {
  return (
    <div className="panel">
      <div className="panel-head">
        <h3>Go deeper</h3>
      </div>
      <ul className="mg-pivots">
        {v.investigations.map((i) => (
          <li key={i.id}>
            <Link to={`/i/${i.id}?v=${v.id}`}>
              <Eye size={15} />
              <span>
                <b>Live investigation</b>
                <span className="small muted">
                  #{i.number} {i.title}
                </span>
              </span>
            </Link>
          </li>
        ))}
        {v.threat_actor && (
          <li>
            <Link to={`/actors/${v.threat_actor.id}`}>
              <Users size={15} />
              <span>
                <b>{v.threat_actor.name}</b>
                <span className="small muted">Everything reported about this actor</span>
              </span>
            </Link>
          </li>
        )}
      </ul>
    </div>
  );
}
