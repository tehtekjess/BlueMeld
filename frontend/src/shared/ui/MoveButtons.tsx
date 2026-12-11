import { useId, type ReactElement } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { toast } from "../toast";
import { Button } from "./Button";

/** Up (-1) or down (1) a list. */
export type MoveBy = -1 | 1;

export interface MoveButtonsProps {
  /** Whether it can go up, and down. */
  up: boolean;
  down: boolean;
  onMove: (by: MoveBy) => void;
  /** The id of what they move. */
  describedBy: string;
  /** Why nothing moves just now, if it doesn't: the buttons say so when they are pointed at, read out or pressed. */
  blocked?: string;
}

/** Move up and Move down, for a row of a list in order. One that can't be made stays, disabled but focusable
 * (`aria-disabled`), so the focus stays on it when the row reaches the end of the list. */
export function MoveButtons({ up, down, onMove, describedBy, blocked }: MoveButtonsProps): ReactElement {
  const why = useId();
  const shared = { blocked, describedBy: blocked === undefined ? describedBy : `${describedBy} ${why}` };
  return (
    <>
      <MoveButton label="Move up" icon={<ArrowUp size={14} />} end={!up} onMove={() => onMove(-1)} {...shared} />
      <MoveButton label="Move down" icon={<ArrowDown size={14} />} end={!down} onMove={() => onMove(1)} {...shared} />
      {blocked !== undefined && (
        <span id={why} className="sr-only">
          {blocked}
        </span>
      )}
    </>
  );
}

interface MoveButtonProps {
  label: string;
  icon: ReactElement;
  /** The row is already at that end of the list. */
  end: boolean;
  onMove: () => void;
  describedBy: string;
  blocked: string | undefined;
}

/** Move up or Move down, named and titled; at the end of the list it does nothing and says it is disabled. Pressing it
 * gives it the focus in every browser: Safari leaves the focus where it was when a button is clicked. */
function MoveButton({ label, icon, end, onMove, describedBy, blocked }: MoveButtonProps): ReactElement {
  return (
    <Button
      size="sm"
      variant="ghost"
      icon={icon}
      aria-label={label}
      title={blocked ?? label}
      aria-disabled={end || blocked !== undefined}
      aria-describedby={describedBy}
      onClick={(e) => {
        e.currentTarget.focus();
        if (blocked !== undefined) toast(blocked);
        else if (!end) onMove();
      }}
    />
  );
}
