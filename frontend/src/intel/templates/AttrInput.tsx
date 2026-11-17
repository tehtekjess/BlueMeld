import type { ReactElement } from "react";
import { EVIDENCE_TYPE_LABEL } from "@shared/format";
import { ALL_TYPES } from "@shared/observables/labels";
import { cx } from "@shared/ui/cx";
import { asList, asNumber, asText, KINDS, type Attr, type AttrKind } from "./attrs";
import type { AttrValue, MergedField } from "./fields";

/** Rows of a list box: one more than the entries, within these bounds. */
const LIST_MIN_ROWS = 2;
const LIST_MAX_ROWS = 6;

interface AttrInputProps {
  a: Attr;
  /** The value set at this level. */
  value: AttrValue | null | undefined;
  /** The field with this level applied (the subtype choices follow its types). */
  eff: MergedField;
  onChange: (v: AttrValue) => void;
}

const splitLines = (text: string): string[] => text.split("\n");

const INPUTS: Readonly<Record<AttrKind, (p: AttrInputProps) => ReactElement>> = {
  text: ({ a, value, onChange }) => (
    <input
      className="input"
      value={asText(value) ?? ""}
      onChange={(e) => onChange(e.target.value)}
      aria-label={a.label}
    />
  ),
  number: ({ a, value, onChange }) => (
    <input
      className="input"
      type="number"
      min={0}
      style={{ width: 100 }}
      value={asNumber(value) ?? ""}
      onChange={(e) => onChange(e.target.value === "" ? 0 : Number(e.target.value))}
      aria-label={a.label}
    />
  ),
  bool: ({ value, onChange }) => (
    <label className="check">
      <input type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked)} /> {value ? "yes" : "no"}
    </label>
  ),
  kind: ({ a, value, onChange }) => (
    <select
      className="select"
      value={asText(value) ?? ""}
      onChange={(e) => onChange(e.target.value)}
      aria-label={a.label}
    >
      {KINDS.map(([k, l]) => (
        <option key={k} value={k}>
          {l}
        </option>
      ))}
    </select>
  ),
  requirement: ({ a, value, onChange }) => (
    <select
      className="select"
      value={asText(value) ?? "recommended"}
      onChange={(e) => onChange(e.target.value)}
      aria-label={a.label}
    >
      <option value="required">Required</option>
      <option value="recommended">Recommended</option>
    </select>
  ),
  role: ({ a, value, onChange }) => (
    <select
      className="select"
      value={asText(value) ?? "affected"}
      onChange={(e) => onChange(e.target.value)}
      aria-label={a.label}
    >
      <option value="source">Source</option>
      <option value="target">Target</option>
      <option value="affected">Affected</option>
    </select>
  ),
  list: ({ a, value, onChange }) => {
    const list = asList(value) ?? [];
    return (
      <textarea
        className="textarea"
        rows={Math.min(LIST_MAX_ROWS, Math.max(LIST_MIN_ROWS, list.length + 1))}
        value={list.join("\n")}
        onChange={(e) => onChange(splitLines(e.target.value))}
        onBlur={(e) =>
          onChange(
            splitLines(e.target.value)
              .map((x) => x.trim())
              .filter(Boolean),
          )
        }
        aria-label={a.label}
      />
    );
  },
  types: ({ value, eff, onChange }) => {
    const options: [string, string][] =
      eff.kind === "evidence" ? Object.entries(EVIDENCE_TYPE_LABEL) : ALL_TYPES.map((t) => [t.key, t.label]);
    return <Checks options={options} value={asList(value) ?? []} onChange={onChange} />;
  },
  subtypes: ({ value, eff, onChange }) => {
    const types = eff.types ?? [];
    const options = ALL_TYPES.filter((t) => types.includes(t.key)).flatMap((t) =>
      t.subtypes.map((s): [string, string] => [s.key, `${t.label}: ${s.label}`]),
    );
    if (!options.length) return <span className="muted small">Pick observable types first.</span>;
    return <Checks options={options} value={asList(value) ?? []} onChange={onChange} />;
  },
};

/** The control that edits one attribute set at this level, by the attribute's type. */
export function AttrInput(props: AttrInputProps): ReactElement {
  return INPUTS[props.a.type](props);
}

interface ChecksProps {
  /** [value, label] pairs. */
  options: [string, string][];
  value: string[];
  onChange: (v: string[]) => void;
}

/** A set of checkboxes; chosen values that are not offered show as warnings. */
function Checks({ options, value, onChange }: ChecksProps): ReactElement {
  return (
    <div className="tpl-checks">
      {options.map(([k, l]) => (
        <label key={k} className={cx("tpl-check", value.includes(k) && "on")}>
          <input
            type="checkbox"
            checked={value.includes(k)}
            onChange={(e) => onChange(e.target.checked ? [...value, k] : value.filter((x) => x !== k))}
          />{" "}
          {l}
        </label>
      ))}
      {value
        .filter((v) => !options.some(([k]) => k === v))
        .map((v) => (
          <span key={v} className="badge badge-warn" title="Not a known value; the server may reject it">
            {v}
          </span>
        ))}
    </div>
  );
}
