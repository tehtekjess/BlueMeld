import type { ReactElement, RefObject } from "react";
import { Expand, ZoomIn, ZoomOut } from "lucide-react";
import { ZOOM } from "./geometry";
import type { LinkChart } from "./LinkChart";

/** The zoom in, zoom out and fit buttons in the chart's corner. */
export function ChartZoomControls({ chartRef }: { chartRef: RefObject<LinkChart | null> }): ReactElement {
  return (
    <div className="lc-zoom">
      <button type="button" onClick={() => chartRef.current?.zoomBy(ZOOM.step)} aria-label="Zoom in">
        <ZoomIn size={15} />
      </button>
      <button type="button" onClick={() => chartRef.current?.zoomBy(1 / ZOOM.step)} aria-label="Zoom out">
        <ZoomOut size={15} />
      </button>
      <button type="button" onClick={() => chartRef.current?.fit(true)} aria-label="Fit everything">
        <Expand size={15} />
      </button>
    </div>
  );
}
