// The editable TTP report: technique, narrative, time, attribution, and the template form built
// from `ttp.fields` (observable fields with candidate chips, systems by role, typed values, and
// the events and evidence behind it). The step-by-step report shows one step's sections at a time.
import { useMemo, type ReactElement } from "react";
import { X } from "lucide-react";
import { api } from "@shared/api";
import { TypedChip } from "@shared/observables/TypedChip";
import { withCoverage } from "@shared/ttp/coverage";
import type { FormField, TTPReport } from "@shared/types";
import { useExclusiveSubmit } from "@shared/ui/useSubmit";
import { Term } from "@shared/ui/Term";
import { useSystemPanel } from "../../systems/context";
import { useBoardCtx } from "../ctx";
import { ObservablePicker } from "../forms/ObservablePicker";
import { AttributionSection } from "./AttributionSection";
import { FieldBlock } from "./FieldBlock";
import { useFormCalls, type FormCalls } from "./formCalls";
import { NarrativeSection } from "./NarrativeSection";
import { fieldStep, type StepKey } from "./steps";
import { SupportBlock } from "./SupportBlock";
import { TechniqueSection } from "./TechniqueSection";
import { TimingSection } from "./TimingSection";
import { obsPayload, retype } from "./ttpObservables";

/** Registers a save in flight with the drawer, which waits for it before Check and Submit. */
export type TrackSave = <T>(p: Promise<T>) => Promise<T>;

const untracked: TrackSave = (p) => p;

/** The labels of each one-of group: "One of: Command line · Script" under its fields. */
function oneOfGroups(fields: FormField[]): Map<string, string[]> {
  const m = new Map<string, string[]>();
  for (const f of fields) if (f.required_group) m.set(f.required_group, [...(m.get(f.required_group) ?? []), f.label]);
  return m;
}

interface SectionProps {
  t: TTPReport;
  calls: FormCalls;
}

/** The template's fields, less "support" (Events and evidence shows it), marked when another field of
 * their one-of group is filled. */
function formFields(t: TTPReport): FormField[] {
  return withCoverage(t.fields).filter((f) => f.key !== "support");
}

/** A block per template field, each one-of group's fields named under each of them. */
function FieldList({ t, calls, fields }: SectionProps & { fields: FormField[] }): ReactElement {
  const systemPanel = useSystemPanel();
  const groups = useMemo(() => oneOfGroups(t.fields), [t.fields]);
  return (
    <div className="tf-fields">
      {fields.map((f) => (
        <FieldBlock
          key={f.key}
          f={f}
          t={t}
          group={f.required_group ? groups.get(f.required_group) : undefined}
          calls={calls}
          onSystem={systemPanel.open}
        />
      ))}
    </div>
  );
}

function TemplateFields({ t, calls }: SectionProps): ReactElement {
  return (
    <section className="tf-sec">
      <div className="tf-label">Technique details</div>
      <FieldList t={t} calls={calls} fields={formFields(t)} />
    </section>
  );
}

/** Observables filed on the report without a field. */
function SupportingObservables({ t, calls }: SectionProps): ReactElement {
  const b = useBoardCtx();
  // one removal at a time, each until the report has reloaded without it: a second click would be refused
  const { running, run } = useExclusiveSubmit<string>();
  const supporting = t.observables.filter((o) => !o.field_key);
  return (
    <section className="tf-sec">
      <div className="tf-label">
        <Term id="observable">Supporting observables</Term> <span className="badge">{supporting.length}</span>
      </div>
      <div className="row wrap" style={{ gap: 4 }}>
        {supporting.map((o) => (
          <span key={o.observable_id} className="picked">
            <TypedChip o={o} onRetype={(v) => void retype({ ttpId: t.id, o, v, fieldKey: "", call: calls.call })} />
            <button
              type="button"
              className="icon-x"
              aria-label="Remove"
              disabled={running !== null}
              onClick={() =>
                void run(o.observable_id, () =>
                  calls.call(() => api.del(`/ttp-reports/${t.id}/observables/${o.observable_id}?field_key=`)),
                )
              }
            >
              <X size={12} />
            </button>
          </span>
        ))}
      </div>
      <ObservablePicker
        invId={b.invId}
        onPick={(v) => calls.call(() => api.post(`/ttp-reports/${t.id}/observables`, obsPayload(v, "")))}
        placeholder="Add a supporting observable"
      />
    </section>
  );
}

/** The template fields of one step; the step's title names them, so they have none. `empty` says why a
 * step without any has nothing to fill. */
function StepFields({ t, calls, step, empty }: SectionProps & { step: StepKey; empty?: string }): ReactElement | null {
  const fields = formFields(t).filter((f) => fieldStep(f) === step);
  if (!fields.length) return empty ? <div className="muted small">{empty}</div> : null;
  return (
    <section className="tf-sec">
      <FieldList t={t} calls={calls} fields={fields} />
    </section>
  );
}

function WhatHappenedStep({ t, calls }: SectionProps): ReactElement {
  return (
    <>
      <NarrativeSection t={t} calls={calls} part="story" />
      <TimingSection t={t} calls={calls} part="time" />
    </>
  );
}

function WhereStep({ t, calls }: SectionProps): ReactElement {
  return <StepFields t={t} calls={calls} step="where" empty="This technique's template asks for no systems." />;
}

function ProofStep({ t, calls }: SectionProps): ReactElement {
  return (
    <>
      <StepFields t={t} calls={calls} step="proof" />
      <SupportBlock t={t} f={t.fields.find((f) => f.kind === "support")} call={calls.call} />
      <SupportingObservables t={t} calls={calls} />
    </>
  );
}

function DetailsStep({ t, calls }: SectionProps): ReactElement {
  return <StepFields t={t} calls={calls} step="details" />;
}

function WhoStep({ t, calls }: SectionProps): ReactElement {
  return (
    <>
      <AttributionSection t={t} calls={calls} />
      <TimingSection t={t} calls={calls} part="confidence" />
    </>
  );
}

function CheckStep({ t, calls }: SectionProps): ReactElement {
  return <NarrativeSection t={t} calls={calls} part="management" />;
}

/** The form's sections in each step of the step-by-step report. */
const STEP_SECTIONS: Readonly<Record<StepKey, (p: SectionProps) => ReactElement>> = {
  technique: TechniqueSection,
  what: WhatHappenedStep,
  where: WhereStep,
  proof: ProofStep,
  details: DetailsStep,
  who: WhoStep,
  check: CheckStep,
};

export interface TTPFormProps {
  t: TTPReport;
  /** Registers each save with the drawer (Check and Submit wait for them). */
  track?: TrackSave;
  /** Show one step of the step-by-step report; the whole form without it. */
  step?: StepKey;
}

/** The TTP report as a form; every field saves as it changes. */
export function TTPForm({ t, track = untracked, step }: TTPFormProps): ReactElement {
  const calls = useFormCalls(t, track);
  if (step) {
    const Sections = STEP_SECTIONS[step];
    return (
      <div className="ttp-form">
        <Sections t={t} calls={calls} />
      </div>
    );
  }
  return (
    <div className="ttp-form">
      {/* ttp-core-* ids: a core gap in "Before you submit" scrolls to its field */}
      <TechniqueSection t={t} calls={calls} />
      <NarrativeSection t={t} calls={calls} />
      <TimingSection t={t} calls={calls} />
      <AttributionSection t={t} calls={calls} />
      <TemplateFields t={t} calls={calls} />
      <SupportBlock t={t} f={t.fields.find((f) => f.kind === "support")} call={calls.call} />
      <SupportingObservables t={t} calls={calls} />
    </div>
  );
}
