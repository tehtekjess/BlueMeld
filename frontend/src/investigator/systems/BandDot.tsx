// A small dot in a band's colour (red, grey or blue space).
import type { ReactElement } from "react";

export interface BandDotProps {
  /** "red", "grey" or "blue". */
  band: string;
  /** Diameter in pixels. */
  size?: number;
}

/** A decorative dot in a band's colour; the band is always named next to it. */
export function BandDot({ band, size = 9 }: BandDotProps): ReactElement {
  return (
    <span
      className={`dot band-${band}`}
      style={{ width: size, height: size, borderRadius: 99, display: "inline-block", flex: "0 0 auto" }}
      aria-hidden
    />
  );
}
