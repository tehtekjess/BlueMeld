import type { ReactElement } from "react";

/** The key in the chart's bottom-left corner: what each shape and line means. */
export function ChartLegend(): ReactElement {
  return (
    <div className="lc-legend">
      <span>
        <i className="lc-lg-card" />
        Board
      </span>
      <span>
        <i className="lc-lg-pill" />
        Shared observable (red: IOC)
      </span>
      <span>
        <i className="lc-lg-line" />
        How the board saw it
      </span>
      <span>
        <i className="lc-lg-line sugg" />
        Suggested link
      </span>
      <span>
        <i className="lc-lg-line link" />
        Linked by a person
      </span>
      <span>
        <i className="lc-lg-q">?</i>
        Open question
      </span>
    </div>
  );
}
