import type { ReactElement } from "react";
import { fmtTime } from "@shared/format";
import type { Bulletin } from "@shared/types";

interface DeliveryPanelProps {
  b: Bulletin;
  /** The workspace's name. */
  wsName: (id: string) => string;
}

/** Where a published bulletin went, and who acknowledged it. */
export function DeliveryPanel({ b, wsName }: DeliveryPanelProps): ReactElement {
  const acks = b.acknowledged_by ?? [];
  return (
    <div className="panel panel-pad col" style={{ gap: 8 }}>
      <div className="section-title">Delivered to</div>
      <ul className="plain-list">
        {(b.delivered_to ?? []).map((d) => (
          <li key={d.workspace_id}>
            {wsName(d.workspace_id)} <span className="muted small">{fmtTime(d.delivered_at)}</span>
          </li>
        ))}
      </ul>
      <div className="section-title">Acknowledged by</div>
      {acks.length ? (
        <ul className="plain-list">
          {acks.map((a, i) => (
            <li key={i}>
              {a.name} <span className="muted small">{fmtTime(a.at)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <div className="muted small">No acknowledgements yet.</div>
      )}
    </div>
  );
}
