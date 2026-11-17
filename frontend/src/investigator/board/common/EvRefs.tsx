// "E3" references to the board's evidence, numbered in upload order.
import type { ReactElement } from "react";

export interface EvRefsProps {
  ids: string[];
  /** Evidence id to its number on the board. */
  index: Map<string, number>;
  onOpen?: (id: string) => void;
}

/** One button per evidence item, by its number on the board; nothing when there are none. */
export function EvRefs({ ids, index, onOpen }: EvRefsProps): ReactElement | null {
  if (!ids.length) return null;
  return (
    <span className="ev-refs">
      {ids.map((id) => (
        <button
          key={id}
          type="button"
          className="ev-ref"
          title="Show the evidence"
          onClick={onOpen ? () => onOpen(id) : undefined}
        >
          E{index.get(id) ?? "?"}
        </button>
      ))}
    </span>
  );
}
