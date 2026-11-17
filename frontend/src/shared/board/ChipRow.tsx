// The row of a card's chips under its text, one per value.
import type { ReactElement, ReactNode } from "react";
import { Check, Plus } from "lucide-react";
import type { Chip } from "../types";
import { obsLabel } from "../observables/labels";
import { cx } from "../ui/cx";
import { chipTitle, iocClass, type ChipHandler } from "./chips";

export interface ChipRowProps {
  chips: Chip[];
  onChip?: ChipHandler;
  /** Untagged chips can't be clicked (tagging is closed); tagged ones still can. */
  disabled?: boolean;
  /** How to tag a value, after the chips when some are untagged. */
  hint?: ReactNode;
}

/** One chip per type and value, in order of appearance. */
function uniqueChips(chips: readonly Chip[]): Chip[] {
  const seen = new Set<string>();
  return chips.filter((c) => {
    const k = `${c.type}:${c.value}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Unique chips as buttons; a click opens the tag menu. */
export function ChipRow({ chips, onChip, disabled, hint }: ChipRowProps): ReactElement | null {
  const uniq = uniqueChips(chips);
  if (!uniq.length) return null;
  const untagged = uniq.some((c) => !c.confirmed);
  return (
    <div className="chip-row">
      {uniq.map((c) => (
        <button
          key={`${c.type}:${c.value}`}
          type="button"
          className={cx("chip", c.confirmed && "confirmed", iocClass(c))}
          onClick={(e) => onChip?.(c, e.currentTarget)}
          disabled={disabled && !c.confirmed}
          title={
            c.confirmed
              ? `${chipTitle(c)}: change type, flag IOC, or remove`
              : "Tag as an observable on this investigation"
          }
        >
          {c.confirmed ? <Check size={11} /> : <Plus size={11} />}
          <span className="chip-kind">{obsLabel(c.type, c.subtype)}</span>
          <span className="ellipsis">{c.value}</span>
          {c.ioc === "yes" && <span className="chip-ioc">IOC</span>}
        </button>
      ))}
      {hint && untagged && <span className="chip-hint">{hint}</span>}
    </div>
  );
}
