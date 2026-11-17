import type { ReactElement } from "react";
import { ObservablePill } from "@shared/board/ObservablePill";
import { cx } from "@shared/ui/cx";
import type { TTPReport } from "@shared/types";
import { IocDecision } from "../common/IocDecision";
import { IocStateBadge } from "../common/IocStateBadge";

interface IocVettingProps {
  t: TTPReport;
  onObservable: (id: string) => void;
  /** Called after an IOC decision. */
  onDecided: () => void;
}

/** The report's observables, once each, with the Intel IOC decision on each. */
export function IocVetting({ t, onObservable, onDecided }: IocVettingProps): ReactElement {
  const uniqueObs = t.observables.filter((o, i, a) => a.findIndex((x) => x.observable_id === o.observable_id) === i);
  const candidates = uniqueObs.filter((o) => o.ioc === "candidate").length;
  return (
    <section className="col" style={{ gap: 6 }}>
      <div className="section-title">
        IOC vetting{" "}
        {candidates > 0 && (
          <span className="badge badge-warn">
            {candidates} candidate{candidates > 1 ? "s" : ""}
          </span>
        )}
      </div>
      {uniqueObs.length ? (
        <ul className="zone-obs">
          {uniqueObs.map((o) => (
            <li key={o.observable_id} className={cx(o.ioc === "candidate" && "candidate")}>
              <div className="row-wrap" style={{ gap: 6 }}>
                <ObservablePill o={o} onClick={() => onObservable(o.observable_id)} />
                <IocStateBadge state={o.ioc} />
              </div>
              <div className="row" style={{ gap: 6 }}>
                <span className="muted tiny grow">{o.field_label || "Supporting"}</span>
                <IocDecision obsId={o.observable_id} state={o.ioc} compact onDone={onDecided} />
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <div className="muted small">The report cites no observables.</div>
      )}
    </section>
  );
}
