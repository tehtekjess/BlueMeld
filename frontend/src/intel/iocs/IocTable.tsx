import type { ReactElement } from "react";
import { useLabels } from "@shared/auth";
import { ago, fmtTime } from "@shared/format";
import { obsLabel } from "@shared/observables/labels";
import { Button } from "@shared/ui/Button";
import { ObservablePill } from "@shared/board/ObservablePill";
import { IocDecision } from "../common/IocDecision";
import type { IocRow } from "./data";

interface IocTableProps {
  rows: IocRow[];
  /** Opens where the observable is seen. */
  onOpen: (o: IocRow) => void;
  /** Called after an IOC decision. */
  onDecided: () => void;
}

/** IOC rows with where they are seen, who decided, and the decision buttons. */
export function IocTable({ rows, onOpen, onDecided }: IocTableProps): ReactElement {
  const labels = useLabels();
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>Indicator</th>
            <th>Type</th>
            <th>{labels.workspace || "Workspace"}</th>
            <th className="num">Boards</th>
            <th>Decision</th>
            <th>First seen</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((o) => (
            <tr key={o.id}>
              <td style={{ minWidth: 220 }}>
                <ObservablePill o={o} onClick={() => onOpen(o)} />
                {o.ioc_note && <div className="muted small">{o.ioc_note}</div>}
              </td>
              <td className="nowrap small">{obsLabel(o.type, o.subtype)}</td>
              <td className="nowrap">{o.workspace_name}</td>
              <td className="num">{o.investigations}</td>
              <td className="small nowrap">{decidedBy(o, labels.intel_cell)}</td>
              <td className="nowrap small" title={fmtTime(o.first_seen)}>
                {ago(o.first_seen)}
              </td>
              <td>
                <div className="row" style={{ justifyContent: "flex-end", gap: 4 }}>
                  <Button size="sm" variant="ghost" onClick={() => onOpen(o)}>
                    Where seen
                  </Button>
                  <IocDecision obsId={o.id} state={o.ioc} note={o.ioc_note} onDone={onDecided} />
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Who made the IOC decision: the Intel cell, the team (a flag), or nobody yet. */
function decidedBy(o: IocRow, cell: string): string {
  if (o.ioc_by_role === "intel") return cell;
  if (o.ioc_by_role === "team") return "flagged by the team";
  return "—";
}
