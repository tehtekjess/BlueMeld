// An observable as a pill: its type, its value, and whether it is an IOC.
import type { ReactElement } from "react";
import type { ObservableRef } from "../types";
import { obsLabel } from "../observables/labels";
import { cx } from "../ui/cx";

export interface ObservablePillProps {
  o: Pick<ObservableRef, "type" | "subtype" | "value" | "ioc">;
  onClick?: () => void;
}

export function ObservablePill({ o, onClick }: ObservablePillProps): ReactElement {
  const cls = cx("obs-pill", o.ioc === "yes" && "ioc", o.ioc === "candidate" && "ioc-candidate");
  const body = (
    <>
      <span className="obs-pill-type">{obsLabel(o.type, o.subtype)}</span>
      <span className="mono ellipsis">{o.value}</span>
      {o.ioc === "yes" && <span className="obs-pill-ioc">IOC</span>}
    </>
  );
  if (!onClick)
    return (
      <span className={cls} title={o.value}>
        {body}
      </span>
    );
  return (
    <button type="button" className={cls + " clickable"} onClick={onClick} title={o.value}>
      {body}
    </button>
  );
}
