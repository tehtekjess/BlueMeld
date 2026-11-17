import type { ReactElement } from "react";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Trash2, Undo2, X } from "lucide-react";
import { Button } from "@shared/ui/Button";
import { cx } from "@shared/ui/cx";
import { ATTRS, KIND_LABEL } from "./attrs";
import { AttrRow } from "./AttrRow";
import { applyLevel, type MergedField, type RawField } from "./fields";

interface FieldCardProps {
  /** The field as stored at this level. */
  f: RawField;
  /** The same field as inherited from the parent level, when this level overrides one. */
  inherited: MergedField | undefined;
  isBase: boolean;
  open: boolean;
  onToggle: () => void;
  onChange: (f: RawField) => void;
  onRemove: () => void;
  /** Absent for the first (or last) field. */
  onUp?: () => void;
  onDown?: () => void;
}

/** One field of a template level: its key and badges, and (open) its attributes. */
export function FieldCard(props: FieldCardProps): ReactElement {
  const { f, inherited, isBase, open, onToggle, onChange, onRemove, onUp, onDown } = props;
  if (f.remove) return <RemovedField f={f} inherited={inherited} onKeep={onRemove} />;
  const eff = applyLevel(inherited, f);
  const kind = eff.kind;
  const attrs = ATTRS.filter((a) => !a.kinds || (kind && a.kinds.includes(kind)));
  return (
    <div className={cx("panel tpl-field", open && "open")}>
      <div className="tpl-field-head">
        <button
          type="button"
          className="btn btn-ghost btn-sm btn-icon"
          onClick={onToggle}
          aria-expanded={open}
          aria-label={open ? "Collapse" : "Expand"}
        >
          {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </button>
        <input
          className="input mono tpl-key"
          value={f.key}
          placeholder="field_key"
          onChange={(e) => onChange({ ...f, key: e.target.value.replace(/\s+/g, "_").toLowerCase() })}
          aria-label="Field key"
          title="A short key, e.g. sender. A key the parent already has makes this an override of that field."
        />
        <FieldBadges f={f} eff={eff} inherited={inherited} isBase={isBase} />
        <span className="spacer" />
        <Button
          size="sm"
          variant="ghost"
          icon={<ArrowUp size={13} />}
          aria-label="Move up"
          disabled={!onUp}
          onClick={onUp}
        />
        <Button
          size="sm"
          variant="ghost"
          icon={<ArrowDown size={13} />}
          aria-label="Move down"
          disabled={!onDown}
          onClick={onDown}
        />
        <Button
          size="sm"
          variant="ghost"
          icon={<X size={13} />}
          aria-label={inherited ? "Stop overriding" : "Delete field"}
          title={inherited ? "Stop overriding (use the inherited field as is)" : "Delete field"}
          onClick={onRemove}
        />
      </div>
      {open && (
        <div className="tpl-attrs">
          {attrs.map((a) => (
            <AttrRow
              key={`${a.key}:${a.label}`}
              a={a}
              f={f}
              eff={eff}
              inherited={inherited}
              isBase={isBase}
              onChange={onChange}
            />
          ))}
        </div>
      )}
    </div>
  );
}

interface FieldBadgesProps {
  f: RawField;
  eff: MergedField;
  inherited: MergedField | undefined;
  isBase: boolean;
}

/** The field's name, kind, requirement and IOC hint, and whether it overrides or is new here. */
function FieldBadges({ f, eff, inherited, isBase }: FieldBadgesProps): ReactElement {
  return (
    <>
      <b className="ellipsis">{eff.label || f.key || "New field"}</b>
      {eff.kind && <span className="badge">{KIND_LABEL[eff.kind] || eff.kind}</span>}
      {eff.requirement === "required" && <span className="badge badge-warn">required</span>}
      {eff.ioc && <span className="badge badge-danger">IOC hint</span>}
      <OriginBadge f={f} inherited={!!inherited} isBase={isBase} />
    </>
  );
}

/** "overrides N attributes" on an inherited field, "new here" on a technique's own field. */
function OriginBadge({
  f,
  inherited,
  isBase,
}: {
  f: RawField;
  inherited: boolean;
  isBase: boolean;
}): ReactElement | null {
  if (inherited) {
    const overrides = Object.keys(f).filter((k) => k !== "key").length;
    return (
      <span className="badge badge-outline" title="Overrides an inherited field">
        overrides {overrides} attribute{overrides === 1 ? "" : "s"}
      </span>
    );
  }
  return isBase ? null : <span className="badge badge-intel">new here</span>;
}

interface RemovedFieldProps {
  f: RawField;
  inherited: MergedField | undefined;
  onKeep: () => void;
}

/** A level entry that drops an inherited field. */
function RemovedField({ f, inherited, onKeep }: RemovedFieldProps): ReactElement {
  return (
    <div className="panel tpl-field removed">
      <div className="tpl-field-head">
        <Trash2 size={14} className="warn" />
        <span>
          Removes the inherited field <b>{inherited?.label || f.key}</b> <span className="mono muted">({f.key})</span>
        </span>
        <span className="spacer" />
        <Button size="sm" variant="ghost" icon={<Undo2 size={13} />} onClick={onKeep}>
          Keep it
        </Button>
      </div>
    </div>
  );
}
