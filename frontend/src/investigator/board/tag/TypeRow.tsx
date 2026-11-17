// One type in the tag menu: a group's best guess (with its number key), or one of its subtypes.
import type { ReactElement } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { typeLabel } from "@shared/observables/labels";
import { cx } from "@shared/ui/cx";
import type { TypeRowModel } from "./model";

/** What the row names: a group to open ("Other…", "Hash…") or a type, with its kind. */
function RowName({ r }: { r: TypeRowModel }): ReactElement {
  const groupOnly = r.head && r.group.best <= 0;
  if (groupOnly && r.group.key === "other")
    return (
      <>
        <span className="muted">Other…</span> <span className="faint tiny">find any type, or add one</span>
      </>
    );
  if (groupOnly) return <span className="muted">{r.group.label}…</span>;
  return (
    <>
      <b>{r.item.label}</b>
      {r.item.label !== typeLabel(r.item.type) && <span className="muted"> · {typeLabel(r.item.type)}</span>}
    </>
  );
}

/** "current" for the chip's own type, else "best guess" for the top match. */
function RowBadge({ best, current }: { best: boolean; current: boolean }): ReactElement | null {
  if (current) return <span className="badge badge-accent">current</span>;
  if (best) return <span className="badge badge-ok">best guess</span>;
  return null;
}

export interface TypeRowProps {
  r: TypeRowModel;
  active: boolean;
  /** The top match (shown as "best guess"). */
  best: boolean;
  /** The chip's own type. */
  current: boolean;
  /** The row's group shows its subtypes. */
  expanded: boolean;
  /** Show the normalized value (it differs from the selection). */
  showValue: boolean;
  onHover: () => void;
  onPick: () => void;
}

export function TypeRow({
  r,
  active,
  best,
  current,
  expanded,
  showValue,
  onHover,
  onPick,
}: TypeRowProps): ReactElement {
  const zero = r.item.score <= 0;
  return (
    <button
      type="button"
      role="option"
      aria-selected={active}
      className={cx("tm-row", !r.head && "tm-sub-row", active && "active", zero && "zero")}
      onMouseDown={(e) => e.preventDefault()}
      onMouseEnter={onHover}
      onClick={onPick}
    >
      <span className="tm-num">{r.num ?? ""}</span>
      <span className="grow ellipsis">
        <RowName r={r} />
        {showValue && !zero && <span className="faint mono tiny"> {r.item.value}</span>}
      </span>
      <RowBadge best={best} current={current} />
      {r.head && r.group.items.length > 1 && (
        <span className="tm-caret" aria-hidden="true">
          {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </span>
      )}
    </button>
  );
}
