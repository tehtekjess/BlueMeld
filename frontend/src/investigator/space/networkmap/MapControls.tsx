import type { ReactElement, RefObject } from "react";
import { Expand, ZoomIn, ZoomOut } from "lucide-react";
import { ZOOM } from "@shared/map/canvasModel";
import type { NetworkCanvas } from "@shared/map/NetworkCanvas";

/** The zoom in, zoom out and fit buttons on the map. */
export function MapControls({ canvasRef }: { canvasRef: RefObject<NetworkCanvas | null> }): ReactElement {
  return (
    <div className="nm-zoom">
      <button onClick={() => canvasRef.current?.zoomBy(ZOOM.step)} aria-label="Zoom in">
        <ZoomIn size={15} />
      </button>
      <button onClick={() => canvasRef.current?.zoomBy(1 / ZOOM.step)} aria-label="Zoom out">
        <ZoomOut size={15} />
      </button>
      <button onClick={() => canvasRef.current?.fit(null)} aria-label="Fit all">
        <Expand size={15} />
      </button>
    </div>
  );
}
