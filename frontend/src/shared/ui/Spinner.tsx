import type { ReactElement } from "react";

/** A spinning indicator, `size` pixels square. */
export function Spinner({ size = 16 }: { size?: number }): ReactElement {
  return <span className="spinner" style={{ width: size, height: size }} />;
}
