import type { ReactElement } from "react";

/** The name of a cell's column: read out with the cell on a wide screen, where the grid's heading shows it, and shown
 * over it once the grid stacks. */
export function CellLabel({ children }: { children: string }): ReactElement {
  return <span className="plan-cell-label">{children}</span>;
}
