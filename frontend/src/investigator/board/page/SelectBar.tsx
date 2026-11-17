// The bar over the composer while events or cards are picked for a TTP report.
import type { ReactElement } from "react";
import { Crosshair } from "lucide-react";
import { plural } from "@shared/format";
import { Button } from "@shared/ui/Button";
import { useSubmit } from "@shared/ui/useSubmit";
import type { Selection } from "./ttpSelection";

export interface SelectBarProps {
  sel: Selection;
  /** The open draft report's key, when the selection can be added to it. */
  draftKey: string | null;
  canReport: boolean;
  /** Adds the selection to the draft; settles once it is done (the selection then clears). */
  onAddToDraft: () => Promise<void>;
  onReport: () => void;
  onClear: () => void;
}

/** "2 events, 1 card": what is picked. */
function pickedText(sel: Selection): string {
  return [sel.events.length && plural(sel.events.length, "event"), sel.cards.length && plural(sel.cards.length, "card")]
    .filter(Boolean)
    .join(", ");
}

export function SelectBar({ sel, draftKey, canReport, onAddToDraft, onReport, onClear }: SelectBarProps): ReactElement {
  // a second click while the first adds would cite everything again
  const add = useSubmit(onAddToDraft);
  return (
    <div className="select-bar" role="status">
      <Crosshair size={14} />
      <span className="small">
        <b>{pickedText(sel)}</b> selected
      </span>
      <span className="spacer" />
      {draftKey !== null && (
        <Button size="sm" busy={add.busy} onClick={() => void add.submit()}>
          Add to {draftKey}
        </Button>
      )}
      {canReport && (
        <Button size="sm" variant="primary" onClick={onReport} kbd="⇧T">
          Report as TTP
        </Button>
      )}
      <Button size="sm" variant="ghost" onClick={onClear}>
        Clear
      </Button>
    </div>
  );
}
