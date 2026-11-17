// The systems and observables two boards share, as pills.
import type { ReactElement } from "react";
import { ObservablePill } from "@shared/board/ObservablePill";
import { SystemPill } from "@shared/board/SystemPill";
import type { Adjacent } from "@shared/types";

export interface SharedValuesProps {
  overlap: Pick<Adjacent, "shared_systems" | "shared_observables">;
  /** A click on a system pill. */
  onSystem: (systemId: string) => void;
}

export function SharedValues({ overlap, onSystem }: SharedValuesProps): ReactElement {
  return (
    <div className="row wrap" style={{ gap: 4 }}>
      {overlap.shared_systems.map((s) => (
        <SystemPill key={s.id} s={s} onClick={() => onSystem(s.id)} />
      ))}
      {overlap.shared_observables.map((o) => (
        <ObservablePill key={o.id} o={{ type: o.type, subtype: null, value: o.value, ioc: o.ioc }} />
      ))}
    </div>
  );
}
