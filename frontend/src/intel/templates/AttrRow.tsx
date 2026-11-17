import type { ReactElement } from "react";
import { attrText, defaultFor, type Attr } from "./attrs";
import { AttrInput } from "./AttrInput";
import { clone, type AttrValue, type MergedField, type RawField } from "./fields";

/** How a level treats one attribute: inherit it (absent), set it here, or clear it (null). */
type Mode = "inherit" | "set" | "clear";

interface AttrRowProps {
  a: Attr;
  /** The field as stored at this level. */
  f: RawField;
  /** The field with this level applied. */
  eff: MergedField;
  inherited: MergedField | undefined;
  isBase: boolean;
  onChange: (f: RawField) => void;
}

function modeOf(f: RawField, a: Attr): Mode {
  if (!Object.prototype.hasOwnProperty.call(f, a.key)) return "inherit";
  return f[a.key] === null ? "clear" : "set";
}

/** The field without the attribute, so it inherits again. */
function without(f: RawField, key: string): RawField {
  return Object.fromEntries(Object.entries(f).filter(([k]) => k !== key)) as RawField;
}

/** One attribute with its inheritance mode: inherit (absent), set here, or clear (null drops the
 * inherited value). */
export function AttrRow({ a, f, eff, inherited, isBase, onChange }: AttrRowProps): ReactElement {
  const mode = modeOf(f, a);
  const inh = inherited?.[a.key];
  const setVal = (v: AttrValue) => onChange({ ...f, [a.key]: v });
  const setMode = (m: string) => {
    if (m === "inherit") onChange(without(f, a.key));
    else if (m === "clear") onChange({ ...f, [a.key]: null });
    else onChange({ ...f, [a.key]: inh !== undefined ? clone(inh) : defaultFor(a) });
  };
  const canInherit = !!inherited;
  return (
    <div className="tpl-attr">
      <div className="tpl-attr-label">
        {a.label}
        {a.hint && <div className="faint tiny">{a.hint}</div>}
      </div>
      <div className="tpl-attr-control">
        <AttrControl mode={mode} a={a} f={f} eff={eff} inh={inh} parentNote={isBase || !inherited} onSet={setVal} />
      </div>
      <select
        className="select tpl-attr-mode"
        value={mode}
        onChange={(e) => setMode(e.target.value)}
        aria-label={`${a.label}: inherit, set, or clear`}
      >
        <option value="inherit">{canInherit ? "Inherit" : "Default"}</option>
        <option value="set">Set here</option>
        {(canInherit || mode === "clear") && <option value="clear">Clear</option>}
      </select>
    </div>
  );
}

interface AttrControlProps {
  mode: Mode;
  a: Attr;
  f: RawField;
  eff: MergedField;
  inh: AttrValue | undefined;
  /** Nothing is inherited here: say "not set" rather than "not set on the parent". */
  parentNote: boolean;
  onSet: (v: AttrValue) => void;
}

function AttrControl({ mode, a, f, eff, inh, parentNote, onSet }: AttrControlProps): ReactElement {
  if (mode === "set") return <AttrInput a={a} value={f[a.key]} eff={eff} onChange={onSet} />;
  if (mode === "clear") return <span className="muted small">cleared: the inherited value is dropped</span>;
  return <span className="muted small">{inheritedText(a, inh, parentNote)}</span>;
}

function inheritedText(a: Attr, inh: AttrValue | undefined, parentNote: boolean): string {
  if (inh !== undefined) return attrText(a, inh);
  return parentNote ? "not set" : "not set on the parent";
}
