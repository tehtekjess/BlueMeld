import type { ReactElement } from "react";
import { cx } from "@shared/ui/cx";
import { Empty } from "@shared/ui/Empty";
import type { QueryLike } from "@shared/ui/QueryState";
import { QueryView } from "@shared/ui/QueryView";
import { TechniqueLabel } from "@shared/ttp/TechniqueLabel";
import { TtpKey } from "@shared/ttp/TtpKey";
import { TtpStatusPill } from "@shared/ttp/TtpStatusPill";
import type { IntelTTPRow } from "@shared/types";

interface TtpPickListProps {
  /** The reports to pick from. */
  reports: QueryLike<IntelTTPRow[]>;
  /** The ids picked. */
  sel: string[];
  onChange: (v: string[]) => void;
}

/** A checklist of TTP reports. */
export function TtpPickList({ reports, sel, onChange }: TtpPickListProps): ReactElement {
  return (
    <QueryView
      query={reports}
      errorTitle="Could not load the TTP reports"
      empty={<Empty title="No TTP reports here yet" />}
    >
      {(rows) => <PickRows rows={rows} sel={sel} onChange={onChange} />}
    </QueryView>
  );
}

interface PickRowsProps {
  rows: IntelTTPRow[];
  sel: string[];
  onChange: (v: string[]) => void;
}

function PickRows({ rows, sel, onChange }: PickRowsProps): ReactElement {
  return (
    <div className="pick-list">
      {rows.map((t) => (
        <label key={t.id} className={cx("pick-row", sel.includes(t.id) && "on")}>
          <input
            type="checkbox"
            checked={sel.includes(t.id)}
            onChange={(e) => onChange(e.target.checked ? [...sel, t.id] : sel.filter((x) => x !== t.id))}
          />
          <div className="grow" style={{ minWidth: 0 }}>
            <div className="row" style={{ gap: 6 }}>
              <TtpKey k={t.key} /> <span className="ellipsis">{t.title}</span>
            </div>
            <div className="muted small row-wrap" style={{ gap: 6 }}>
              <TechniqueLabel t={t.technique} attackId={t.attack_id} />
              <span>· {t.workspace_name}</span>
              {t.threat_actor && <span>· {t.threat_actor.name}</span>}
              <TtpStatusPill status={t.status_label} />
            </div>
          </div>
        </label>
      ))}
    </div>
  );
}
