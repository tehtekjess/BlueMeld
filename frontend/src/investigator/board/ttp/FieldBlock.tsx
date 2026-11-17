// One template field of a TTP report: its state, help, and the control for its kind (observables
// with candidate chips, systems by role, a typed value, or a count of events and evidence).
import type { ReactElement } from "react";
import { Plus, X } from "lucide-react";
import { api } from "@shared/api";
import { SystemPill } from "@shared/board/SystemPill";
import { TypedChip } from "@shared/observables/TypedChip";
import { cx } from "@shared/ui/cx";
import { useLatestChoice, useLatestSaver } from "@shared/ui/useLatestSave";
import { useExclusiveSubmit } from "@shared/ui/useSubmit";
import { EVIDENCE_TYPE_LABEL } from "@shared/format";
import type { FieldKind, FormField, TTPReport } from "@shared/types";
import { AutoText } from "../common/AutoText";
import { useFieldDraft } from "../common/useFieldDraft";
import { useBoardCtx } from "../ctx";
import { endpointBody } from "../forms/endpoints";
import { ObservablePicker } from "../forms/ObservablePicker";
import { SystemPicker } from "../forms/SystemPicker";
import { FieldMarker } from "./FieldMarker";
import type { FormCalls } from "./formCalls";
import { obsPayload, retype } from "./ttpObservables";

type TemplateValue = string | number | null;

interface BodyProps {
  f: FormField;
  t: TTPReport;
  calls: FormCalls;
  /** The field's current template value (text, enum and number fields). */
  value: TemplateValue | undefined;
  patchValue: (v: TemplateValue) => Promise<void>;
  onSystem: (id: string) => void;
}

/** A template value as the text its control shows. */
function asText(value: TemplateValue | undefined): string {
  return value === null || value === undefined ? "" : String(value);
}

/** The observable types a field accepts, or undefined for any. */
function fieldTypes(f: FormField): string[] | undefined {
  return f.types?.length ? f.types : undefined;
}

function FiledObservables({ f, t, calls }: Pick<BodyProps, "f" | "t" | "calls">): ReactElement | null {
  // one removal at a time, each until the report has reloaded without it: a second click would be refused
  const { running, run } = useExclusiveSubmit<string>();
  const filed = t.observables.filter((o) => o.field_key === f.key);
  if (!filed.length) return null;
  return (
    <div className="row wrap" style={{ gap: 4 }}>
      {filed.map((o) => (
        <span key={o.observable_id} className="picked">
          <TypedChip
            o={o}
            types={fieldTypes(f)}
            onRetype={(v) => void retype({ ttpId: t.id, o, v, fieldKey: f.key, call: calls.call })}
          />
          <button
            type="button"
            className="icon-x"
            aria-label={`Remove from ${f.label}`}
            disabled={running !== null}
            onClick={() =>
              void run(o.observable_id, () =>
                calls.call(() =>
                  api.del(`/ttp-reports/${t.id}/observables/${o.observable_id}?field_key=${encodeURIComponent(f.key)}`),
                ),
              )
            }
          >
            <X size={12} />
          </button>
        </span>
      ))}
    </div>
  );
}

/** The board's confirmed observables that fit the empty field, one click to file. A chip waits until the
 * report has reloaded with it filed, so a second click files nothing again. */
function CandidateChips({ f, t, calls }: Pick<BodyProps, "f" | "t" | "calls">): ReactElement | null {
  const { running, run } = useExclusiveSubmit<string>();
  const filed = t.observables.filter((o) => o.field_key === f.key);
  const cands = (t.candidates[f.key] ?? []).filter((c) => !filed.some((o) => o.observable_id === c.observable_id));
  if (!cands.length) return null;
  return (
    <div className="row wrap cand-row" style={{ gap: 4 }}>
      <span className="faint tiny">On this board:</span>
      {cands.map((c) => (
        <button
          key={c.observable_id}
          type="button"
          className="cand-chip"
          title={`File under ${f.label}`}
          disabled={running !== null}
          onClick={() =>
            void run(c.observable_id, () =>
              calls.call(() =>
                api.post(`/ttp-reports/${t.id}/observables`, { observable_id: c.observable_id, field_key: f.key }),
              ),
            )
          }
        >
          <Plus size={11} /> <span className="mono ellipsis">{c.value}</span>
        </button>
      ))}
    </div>
  );
}

function ObservableFieldBody({ f, t, calls }: BodyProps): ReactElement {
  const b = useBoardCtx();
  const filedCount = t.observables.filter((o) => o.field_key === f.key).length;
  const canAdd = (f.multiple ?? false) || filedCount === 0;
  return (
    <>
      <FiledObservables f={f} t={t} calls={calls} />
      {canAdd && <CandidateChips f={f} t={t} calls={calls} />}
      {canAdd && (
        <ObservablePicker
          invId={b.invId}
          types={fieldTypes(f)}
          onPick={(v) => calls.call(() => api.post(`/ttp-reports/${t.id}/observables`, obsPayload(v, f.key)))}
          placeholder={`Add by value${f.types?.length ? ` (${f.types.join(", ")})` : ""}`}
        />
      )}
    </>
  );
}

function SystemFieldBody({ f, t, calls, onSystem }: BodyProps): ReactElement {
  const b = useBoardCtx();
  const role = f.role || "affected";
  const list = t.systems.filter((s) => s.role === role);
  return (
    <>
      {list.length > 0 && (
        <div className="row wrap" style={{ gap: 4 }}>
          {list.map((s) => (
            <span key={s.system_id} className="picked">
              <SystemPill s={s} onClick={() => onSystem(s.system_id)} />
              <button
                className="icon-x"
                aria-label={`Remove ${s.label}`}
                onClick={() =>
                  void calls.systems((current) =>
                    current.filter((x) => !(x.system_id === s.system_id && x.role === role)),
                  )
                }
              >
                <X size={12} />
              </button>
            </span>
          ))}
        </div>
      )}
      {(f.multiple !== false || list.length === 0) && (
        <SystemPicker
          wsId={b.wsId}
          value={null}
          exclude={list.map((s) => s.system_id)}
          onChange={(v) => {
            if (v) void calls.systems((current) => [...current, { ...endpointBody(v), role }]);
          }}
          onPickSubnet={
            f.multiple === false
              ? undefined
              : (systems) =>
                  void calls.systems((current) => [...current, ...systems.map((x) => ({ system_id: x.id, role }))])
          }
          placeholder={`Add a ${f.label.toLowerCase()}`}
        />
      )}
    </>
  );
}

function TextFieldBody({ f, value, calls, patchValue }: BodyProps): ReactElement {
  return (
    <AutoText
      single
      value={asText(value)}
      onSave={(v) => patchValue(v || null)}
      onSaving={calls.track}
      ariaLabel={f.label}
    />
  );
}

/** A choice saved on change, one save at a time, the last choice winning. */
function EnumFieldBody({ f, value, calls, patchValue }: BodyProps): ReactElement {
  const choice = useLatestChoice(asText(value), (v: string) => calls.call(() => patchValue(v || null)));
  return (
    <select
      className="select"
      value={choice.value}
      onChange={(e) => choice.choose(e.target.value)}
      aria-label={f.label}
    >
      <option value="">—</option>
      {(f.options ?? []).map((o) => (
        <option key={o}>{o}</option>
      ))}
    </select>
  );
}

/** A number saved on blur when it changed, one save at a time, the last one winning. A value saved
 * meanwhile (a refresh) doesn't replace what is being typed. */
function NumberFieldBody({ f, value, calls, patchValue }: BodyProps): ReactElement {
  const saver = useLatestSaver((v: string | null) => calls.call(() => patchValue(v)));
  const draft = useFieldDraft(asText(value));
  return (
    <div className="row" style={{ gap: 6 }}>
      <input
        className="input"
        style={{ width: 140 }}
        type="number"
        value={draft.text}
        onChange={(e) => draft.setText(e.target.value)}
        onFocus={draft.onFocus}
        onBlur={() => {
          draft.onBlur();
          const v = draft.text;
          if (v !== asText(value)) void saver.save(v === "" ? null : v);
        }}
        aria-label={f.label}
      />
      {f.unit && <span className="muted small">{f.unit}</span>}
    </div>
  );
}

/** What an event, evidence or support field counts. */
function countNoun(f: FormField): string {
  if (f.kind === "event") return "events";
  if (f.kind !== "evidence") return "events or evidence";
  const types = f.types?.length ? ` (${f.types.map((x) => EVIDENCE_TYPE_LABEL[x] || x).join(", ")})` : "";
  return `evidence items${types}`;
}

/** Events and evidence are added under "Events and evidence"; the field shows how many it has. */
function CountFieldBody({ f }: BodyProps): ReactElement {
  return (
    <div className="muted small">
      {f.count} of {f.min ?? 1} {countNoun(f)}. Add them under Events and evidence below.
    </div>
  );
}

const FIELD_BODIES: Partial<Record<FieldKind, (p: BodyProps) => ReactElement>> = {
  observable: ObservableFieldBody,
  system: SystemFieldBody,
  text: TextFieldBody,
  enum: EnumFieldBody,
  number: NumberFieldBody,
};

export interface FieldBlockProps {
  f: FormField;
  t: TTPReport;
  /** The labels of the field's one-of group (shown when there are several). */
  group?: string[];
  calls: FormCalls;
  onSystem: (id: string) => void;
}

export function FieldBlock({ f, t, group, calls, onSystem }: FieldBlockProps): ReactElement {
  const b = useBoardCtx();
  const patchValue = (v: TemplateValue): Promise<void> =>
    calls.track(api.patch(`/ttp-reports/${t.id}`, { template_values: { [f.key]: v } }).then(b.changed));
  const Body = FIELD_BODIES[f.kind] ?? CountFieldBody;
  const missing = !f.satisfied && !f.covered && f.requirement === "required";
  return (
    <div className={cx("tf-field", missing && "missing")} id={`ttp-field-${f.key}`}>
      <div className="tf-field-head">
        <FieldMarker f={f} />
      </div>
      {f.help && <div className="faint small">{f.help}</div>}
      {group && group.length > 1 && <div className="faint tiny">One of: {group.join(" · ")}</div>}
      <Body f={f} t={t} calls={calls} value={t.template_values[f.key]} patchValue={patchValue} onSystem={onSystem} />
    </div>
  );
}
