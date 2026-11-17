// The tag menu's head: the value (or a box to type one), and whether it is on the board already.
import type { ReactElement } from "react";
import { Check } from "lucide-react";
import { obsLabel } from "@shared/observables/labels";
import type { Chip } from "@shared/types";
import type { ConfirmedChip } from "./model";

/** "On this investigation" for a tagged chip, "suggested" for an auto-detected one. */
function ChipBadge({
  chip,
  confirmedChip,
}: {
  chip: Chip | null;
  confirmedChip: ConfirmedChip | null;
}): ReactElement | null {
  if (confirmedChip)
    return (
      <span className="badge badge-accent" title="Already on this investigation">
        <Check size={10} /> {obsLabel(confirmedChip.type, confirmedChip.subtype)}
      </span>
    );
  if (chip) return <span className="badge badge-outline">suggested</span>;
  return null;
}

export interface TagMenuHeadProps {
  /** The menu asks for a value instead of showing a selection. */
  free: boolean;
  typed: string;
  onType: (v: string) => void;
  /** The value shown: the chip's, or the selection. */
  value: string;
  chip: Chip | null;
  confirmedChip: ConfirmedChip | null;
}

export function TagMenuHead({ free, typed, onType, value, chip, confirmedChip }: TagMenuHeadProps): ReactElement {
  return (
    <div className="tm-head">
      {free ? (
        <input
          className="input mono"
          autoFocus
          value={typed}
          onChange={(e) => onType(e.target.value)}
          placeholder="Type or paste a value to add"
          aria-label="Value"
        />
      ) : (
        <>
          <span className="tm-value mono ellipsis" title={value}>
            {value}
          </span>
          <ChipBadge chip={chip} confirmedChip={confirmedChip} />
        </>
      )}
    </div>
  );
}
