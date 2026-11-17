import type { ReactElement } from "react";
import { Field } from "@shared/ui/Field";
import { Toggle } from "../common/Toggle";
import {
  ALLOWANCE_HINT,
  COACH_HINTS,
  MODELS_HINT,
  POLICY_HINTS,
  POLICY_LABELS,
  POLICY_OFF_LABEL,
  REASONS_HINT,
} from "./hints";
import { allowanceOf, type OrgPanelProps } from "./orgDraft";

/** The investigation coach's mode, the model policy behind it, each person's model allowance, and the model each
 * task asks. */
export function CoachPanel({ org, draft: d, set }: OrgPanelProps): ReactElement {
  const intelCell = org.labels.intel_cell || "Intel cell";
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Investigation coach and models</h3>
      </div>
      <div className="panel-pad admin-form">
        <Field label="Coach mode" hint={COACH_HINTS[d.coach_mode]}>
          <select className="select" value={d.coach_mode} onChange={(e) => set("coach_mode", e.target.value)}>
            {org.options.coach_modes.map((m) => (
              <option key={m} value={m}>
                {m.charAt(0).toUpperCase() + m.slice(1)}
              </option>
            ))}
          </select>
        </Field>
        <Toggle
          checked={d.coach_mode_locked}
          onChange={(v) => set("coach_mode_locked", v)}
          label="Lock the coach mode"
          hint="When locked, workspace-level coach mode overrides are ignored."
        />
        <Field label="Model policy" hint={POLICY_HINTS[d.model_policy]}>
          <select className="select" value={d.model_policy} onChange={(e) => set("model_policy", e.target.value)}>
            {org.options.model_policies.map((m) => (
              <option key={m} value={m}>
                {POLICY_LABELS[m] ?? POLICY_OFF_LABEL}
              </option>
            ))}
          </select>
        </Field>
        <Toggle
          checked={d.pii_redaction}
          onChange={(v) => set("pii_redaction", v)}
          label="PII redaction"
          hint="Redact emails, phone numbers, and card numbers before any model call; the mapping stays on the server."
        />
        <Toggle
          checked={d.coach_show_reasons}
          onChange={(v) => set("coach_show_reasons", v)}
          label="Show why the question bank asked"
          hint={REASONS_HINT}
        />
        <AllowanceFields org={org} draft={d} set={set} />
        <ModelFields org={org} draft={d} set={set} />
        {org.coach_paused && <div className="callout callout-warn small">The {intelCell} has paused the coach.</div>}
      </div>
    </section>
  );
}

/** How many coach answers each person may have from a model, per hour and per day. */
function AllowanceFields({ org, draft: d, set }: OrgPanelProps): ReactElement {
  const allowance = allowanceOf(org);
  return (
    <fieldset className="admin-subform">
      <legend>Model answers per person</legend>
      <p className="muted small">{ALLOWANCE_HINT}</p>
      <div className="form-row">
        <Field label="Per hour">
          <input
            className="input"
            inputMode="numeric"
            value={d.coach_per_hour}
            placeholder={`Default (${allowance.per_hour})`}
            onChange={(e) => set("coach_per_hour", e.target.value)}
          />
        </Field>
        <Field label="Per day">
          <input
            className="input"
            inputMode="numeric"
            value={d.coach_per_day}
            placeholder={`Default (${allowance.per_day})`}
            onChange={(e) => set("coach_per_day", e.target.value)}
          />
        </Field>
      </div>
    </fieldset>
  );
}

/** The model each task asks: an admin's choice, or the task's default. */
function ModelFields({ org, draft: d, set }: OrgPanelProps): ReactElement | null {
  const tasks = org.options.model_tasks ?? [];
  const models = org.options.models ?? [];
  if (!tasks.length) return null;
  const name = (id: string): string => models.find((m) => m.id === id)?.label ?? id;
  return (
    <fieldset className="admin-subform">
      <legend>Models</legend>
      <p className="muted small">{MODELS_HINT}</p>
      {tasks.map((t) => (
        <Field key={t.task} label={t.label}>
          <select
            className="select"
            value={d.models[t.task] ?? ""}
            onChange={(e) => set("models", { ...d.models, [t.task]: e.target.value })}
          >
            <option value="">Default ({name(t.default)})</option>
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </Field>
      ))}
    </fieldset>
  );
}
