import { useRef, useState, type ReactElement } from "react";
import { ObservablePill } from "../board/ObservablePill";
import type { IocState } from "../types";
import type { TypedValue } from "./TypeFinder";
import { TypeMenu } from "./TypeMenu";
import "./typemenu.css";

/** An observable chip that changes its type when clicked. */
export function TypedChip({
  o,
  types,
  onRetype,
}: {
  o: TypedValue & { ioc?: IocState | null };
  types?: string[];
  onRetype: (v: TypedValue) => void;
}): ReactElement {
  const ref = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <span ref={ref} className="typed-chip" title="Click to change the type">
      <ObservablePill o={{ ...o, ioc: o.ioc || "unassessed" }} onClick={() => setOpen((x) => !x)} />
      {open && ref.current && (
        <TypeMenu
          anchor={ref.current}
          value={o.raw ?? o.value}
          current={o}
          types={types}
          onPick={(v) => onRetype({ ...v, raw: o.raw ?? o.value })}
          onClose={() => setOpen(false)}
        />
      )}
    </span>
  );
}
