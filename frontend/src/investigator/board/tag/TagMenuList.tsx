// The tag menu's rows: the types the value may be, then the follow-up actions.
import type { ReactElement } from "react";
import { cx } from "@shared/ui/cx";
import { useTermTip } from "@shared/ui/useTermTip";
import { sameType, type ActionRowModel, type ConfirmedChip, type Row } from "./model";
import { TypeRow } from "./TypeRow";

interface ActionButtonProps {
  r: ActionRowModel;
  active: boolean;
  /** The first action: a rule separates it from the types. */
  first: boolean;
  onHover: () => void;
  onPick: () => void;
}

/** An action row; resting the mouse on it explains its glossary term beside the menu. */
function ActionButton({ r, active, first, onHover, onPick }: ActionButtonProps): ReactElement {
  const tip = useTermTip(r.term, { placement: "side" });
  return (
    <>
      <button
        type="button"
        role="option"
        aria-selected={active}
        className={cx("tm-row", "tm-action", active && "active", r.danger && "danger", first && "first-action")}
        onMouseDown={(e) => e.preventDefault()}
        onMouseEnter={onHover}
        onClick={onPick}
        {...tip.trigger}
      >
        {r.check !== undefined ? (
          <input type="checkbox" tabIndex={-1} readOnly checked={r.check} aria-hidden="true" />
        ) : (
          r.icon
        )}
        <span className="grow ellipsis">{r.label}</span>
        {r.hint && <span className="faint tiny mono">{r.hint}</span>}
      </button>
      {tip.tooltip}
    </>
  );
}

export interface TagMenuListProps {
  rows: Row[];
  /** How many of the rows are types (the actions follow). */
  typeCount: number;
  active: number;
  /** The value as selected or typed. */
  text: string;
  confirmedChip: ConfirmedChip | null;
  expanded: ReadonlySet<string>;
  onHover: (i: number) => void;
  onPick: (r: Row) => void;
}

export function TagMenuList({
  rows,
  typeCount,
  active,
  text,
  confirmedChip,
  expanded,
  onHover,
  onPick,
}: TagMenuListProps): ReactElement {
  return (
    <div className="tm-list" role="listbox">
      {!text.trim() && <div className="muted small tm-empty">Type a value: IP, domain, hash, account, URL…</div>}
      {rows.map((r, i) =>
        r.kind === "type" ? (
          <TypeRow
            key={r.key}
            r={r}
            active={i === active}
            best={i === 0 && r.group.best > 0}
            current={!!confirmedChip && sameType(confirmedChip, r.item)}
            expanded={expanded.has(r.group.key)}
            showValue={r.item.value !== text.trim()}
            onHover={() => onHover(i)}
            onPick={() => onPick(r)}
          />
        ) : (
          <ActionButton
            key={r.key}
            r={r}
            active={i === active}
            first={i === typeCount}
            onHover={() => onHover(i)}
            onPick={() => onPick(r)}
          />
        ),
      )}
    </div>
  );
}
