// A template field's state: filled, missing (required) or open, with its requirement.
import type { ReactElement } from "react";
import { AlertTriangle, CheckCircle2, Circle } from "lucide-react";
import { cx } from "@shared/ui/cx";
import type { FormField } from "@shared/types";

function StateIcon({ f }: { f: FormField }): ReactElement {
  if (f.satisfied) return <CheckCircle2 size={13} className="ok" />;
  if (f.requirement === "required" && !f.covered) return <AlertTriangle size={13} className="warn" />;
  return <Circle size={13} className="faint" />;
}

function Requirement({ f }: { f: FormField }): ReactElement {
  if (f.covered) return <span className="faint tiny">not needed: another option is filled</span>;
  if (f.requirement === "required")
    return <span className={cx("badge", f.satisfied ? "badge-outline" : "badge-warn")}>required</span>;
  return <span className="faint tiny">recommended</span>;
}

/** The field's icon, label, requirement, and IOC hint. */
export function FieldMarker({ f }: { f: FormField }): ReactElement {
  return (
    <>
      <StateIcon f={f} />
      <b>{f.label}</b>
      <Requirement f={f} />
      {f.ioc && (
        <span className="badge badge-outline" title="Values here are usually IOCs">
          IOC
        </span>
      )}
    </>
  );
}
