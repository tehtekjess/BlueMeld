import type { ReactElement } from "react";
import { GitMerge, X } from "lucide-react";
import { plural } from "@shared/format";
import { Button } from "@shared/ui/Button";

/** A merge needs at least two systems. */
const MIN_MERGE_SYSTEMS = 2;

/** "2 hidden in collapsed subnets", "1 hidden in a collapsed subnet". */
function hiddenText(hidden: number): string {
  return hidden === 1 ? "1 hidden in a collapsed subnet" : `${hidden} hidden in collapsed subnets`;
}

/** The bar shown while systems are selected: how many (and how many of them are hidden in collapsed subnets, which
 * a merge includes too), Merge into…, and Clear. */
export function SelectionBar({
  count,
  hidden,
  onMerge,
  onClear,
}: {
  count: number;
  hidden: number;
  onMerge: () => void;
  onClear: () => void;
}): ReactElement {
  return (
    <div className="nmv-selbar" role="status">
      <b>{plural(count, "system")} selected</b>
      {hidden > 0 && <span className="muted">· {hiddenText(hidden)}</span>}
      <span className="muted small hide-sm">Shift-click to add or remove</span>
      <Button
        size="sm"
        variant="primary"
        icon={<GitMerge size={13} />}
        disabled={count < MIN_MERGE_SYSTEMS}
        onClick={onMerge}
      >
        Merge into…
      </Button>
      <Button size="sm" variant="ghost" icon={<X size={13} />} onClick={onClear}>
        Clear
      </Button>
    </div>
  );
}
