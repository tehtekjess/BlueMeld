import { useMemo, type ReactElement } from "react";
import { Plus, Trash2 } from "lucide-react";
import { useLabels } from "@shared/auth";
import { allTypes, typeLabel } from "@shared/observables/labels";
import { Button } from "@shared/ui/Button";
import { useFieldLabelId } from "@shared/ui/Field";
import { LoadError } from "@shared/ui/LoadError";
import type { IocRow } from "../iocs/data";
import { useRejectedIocs } from "./data";
import type { Indicator } from "./form";
import { notIocDecision, notIocIndex } from "./notIocs";

type TypeOption = ReturnType<typeof allTypes>[number];

interface IndicatorEditorProps {
  value: Indicator[];
  onChange: (v: Indicator[]) => void;
  disabled?: boolean;
}

/** The indicators a bulletin releases: type (and subtype), value and note per row. Inside a Field, the field's
 * label names the rows as a group. While it can be edited, a value the Intel cell decided is not an IOC is
 * marked with a warning (it can still be released). */
export function IndicatorEditor({ value, onChange, disabled }: IndicatorEditorProps): ReactElement {
  const labelId = useFieldLabelId();
  // observable types an indicator can carry: the taxonomy and the organization's custom types
  const types = allTypes();
  const rejected = useRejectedIocs(!disabled);
  const index = useMemo(() => notIocIndex(rejected.data ?? []), [rejected.data]);
  const upd = (i: number, patch: Partial<Indicator>) =>
    onChange(value.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return (
    <div className="col" style={{ gap: 6 }} role="group" aria-labelledby={labelId}>
      {value.length > 0 && (
        <div className="table-wrap">
          <table className="table ioc-table">
            <thead>
              <tr>
                <th>Type</th>
                <th>Value</th>
                <th>Note</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {value.map((ind, i) => (
                <IndicatorRow
                  key={i}
                  ind={ind}
                  types={types}
                  disabled={disabled}
                  notIoc={disabled ? undefined : notIocDecision(index, ind)}
                  onPatch={(patch) => upd(i, patch)}
                  onRemove={() => onChange(value.filter((_, j) => j !== i))}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!disabled && (
        <div>
          <Button
            size="sm"
            icon={<Plus size={13} />}
            onClick={() => onChange([...value, { type: "ip", subtype: null, value: "", note: "" }])}
          >
            Add indicator
          </Button>
        </div>
      )}
      {disabled && !value.length && <span className="muted small">None</span>}
      {rejected.error && (
        <LoadError
          error={rejected.error}
          onRetry={() => void rejected.refetch()}
          title="Could not check the indicators against the IOC decisions"
        />
      )}
    </div>
  );
}

interface IndicatorRowProps {
  ind: Indicator;
  types: TypeOption[];
  disabled?: boolean;
  /** The Intel cell decided this value is not an IOC. */
  notIoc?: IocRow;
  onPatch: (patch: Partial<Indicator>) => void;
  onRemove: () => void;
}

/** "The {Intel cell} decided this is not an IOC", with its note: a warning, not a block. */
function NotIocWarning({ decision }: { decision: IocRow }): ReactElement {
  const cell = useLabels().intel_cell || "Intel cell";
  const note = decision.ioc_note ? `: ${decision.ioc_note}` : "";
  return (
    <div className="callout callout-warn small" role="note">
      The {cell} decided this is not an IOC{note}. It can still be released.
    </div>
  );
}

function IndicatorRow({ ind, types, disabled, notIoc, onPatch, onRemove }: IndicatorRowProps): ReactElement {
  return (
    <tr>
      <td style={{ width: 200 }}>
        <IndicatorTypeSelect ind={ind} types={types} disabled={disabled} onPatch={onPatch} />
      </td>
      <td>
        <input
          className="input mono"
          value={ind.value}
          onChange={(e) => onPatch({ value: e.target.value })}
          disabled={disabled}
          aria-label="Indicator value"
        />
        {notIoc && <NotIocWarning decision={notIoc} />}
      </td>
      <td>
        <input
          className="input"
          value={ind.note || ""}
          onChange={(e) => onPatch({ note: e.target.value })}
          disabled={disabled}
          aria-label="Indicator note"
        />
      </td>
      <td style={{ width: 40 }}>
        {!disabled && (
          <Button
            variant="ghost"
            size="sm"
            icon={<Trash2 size={13} />}
            aria-label="Remove indicator"
            onClick={onRemove}
          />
        )}
      </td>
    </tr>
  );
}

/** The indicator's type, and its subtype when the type has several. An unknown type stays listed. */
function IndicatorTypeSelect({ ind, types, disabled, onPatch }: Omit<IndicatorRowProps, "onRemove">): ReactElement {
  const keys = types.map((t) => t.key);
  const subs = types.find((t) => t.key === ind.type)?.subtypes ?? [];
  return (
    <div className="row" style={{ gap: 4 }}>
      <select
        className="select"
        value={ind.type}
        onChange={(e) => onPatch({ type: e.target.value, subtype: null })}
        disabled={disabled}
        aria-label="Indicator type"
      >
        {!keys.includes(ind.type) && <option value={ind.type}>{typeLabel(ind.type)}</option>}
        {keys.map((k) => (
          <option key={k} value={k}>
            {typeLabel(k)}
          </option>
        ))}
      </select>
      {subs.length > 1 && (
        <select
          className="select"
          value={ind.subtype || ""}
          onChange={(e) => onPatch({ subtype: e.target.value || null })}
          disabled={disabled}
          aria-label="Indicator subtype"
        >
          <option value="">Any</option>
          {subs.map((st) => (
            <option key={st.key} value={st.key}>
              {st.label}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}
