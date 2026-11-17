// "Technique details": the TTP template's fields, each with what the report holds for it.
import type { ReactElement, ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Circle } from "lucide-react";
import type { FormField } from "../types";
import { ObservablePill } from "../board/ObservablePill";
import { SystemPill } from "../board/SystemPill";
import { withCoverage } from "./coverage";
import { RSection } from "./RSection";
import { fieldsOf, templateValueOf, type TtpSectionProps } from "./sections";

type FieldRowProps = Pick<TtpSectionProps, "ttp" | "mgmt" | "onSystem" | "onObservable"> & { f: FormField };

/** The template's fields (support fields aside); nothing when the report has none. */
export function FieldsSection({ ttp, mgmt, extra, onSystem, onObservable }: TtpSectionProps): ReactElement | null {
  const fields = withCoverage(fieldsOf(ttp)).filter((f) => f.kind !== "support");
  if (!fields.length) return null;
  return (
    <RSection title="Technique details" extra={extra}>
      <dl className="ttp-fields">
        {fields.map((f) => (
          <FieldRow key={f.key} f={f} ttp={ttp} mgmt={mgmt} onSystem={onSystem} onObservable={onObservable} />
        ))}
      </dl>
    </RSection>
  );
}

function observableValue({ f, ttp, onObservable }: FieldRowProps): ReactNode {
  const obs = ttp.observables.filter((o) => o.field_key === f.key);
  if (!obs.length) return null;
  return (
    <span className="row wrap" style={{ gap: 4 }}>
      {obs.map((o) => (
        <ObservablePill key={o.observable_id} o={o} onClick={onObservable ? () => onObservable(o) : undefined} />
      ))}
    </span>
  );
}

function systemValue({ f, ttp, onSystem }: FieldRowProps): ReactNode {
  const sys = ttp.systems.filter((s) => s.role === f.role);
  if (!sys.length) return null;
  return (
    <span className="row wrap" style={{ gap: 4 }}>
      {sys.map((s) => (
        <SystemPill key={s.system_id} s={s} onClick={onSystem ? () => onSystem(s.system_id) : undefined} />
      ))}
    </span>
  );
}

function templateValue({ f, ttp }: FieldRowProps): ReactNode {
  const v = templateValueOf(ttp, f.key);
  if (v === undefined || v === null || v === "") return null;
  return (
    <span>
      {String(v)}
      {f.unit ? ` ${f.unit}` : ""}
    </span>
  );
}

/** What the report holds for a field; null when it holds nothing. */
function fieldValue(p: FieldRowProps): ReactNode {
  const { f } = p;
  if (f.kind === "observable") return observableValue(p);
  if (f.kind === "system") return systemValue(p);
  if (f.kind === "event" || f.kind === "evidence") return f.count ? <span className="small">{f.count}</span> : null;
  return templateValue(p);
}

/** Met, missing and required, or optional. */
function FieldState({ f }: { f: FormField }): ReactElement {
  if (f.satisfied) return <CheckCircle2 size={12} className="ok" />;
  if (f.requirement === "required" && !f.covered) return <AlertTriangle size={12} className="warn" />;
  return <Circle size={12} className="faint" />;
}

function FieldRow(p: FieldRowProps): ReactElement | null {
  const { f, mgmt } = p;
  const value = fieldValue(p);
  if (mgmt && value === null) return null;
  const missingRequired = f.requirement === "required" && !f.satisfied && !f.covered;
  return (
    <>
      <dt>
        {!mgmt && <FieldState f={f} />} {f.label}
        {!mgmt && missingRequired && (
          <span className="badge badge-warn" style={{ marginLeft: 4 }}>
            required
          </span>
        )}
      </dt>
      <dd>{value ?? <span className="faint small">—</span>}</dd>
    </>
  );
}
