import type { ReactElement } from "react";

export interface TtpKeyProps {
  /** The report's key, such as "BLUE1-T7". */
  k: string;
  /** Makes the key a button that opens the report. */
  onClick?: () => void;
}

/** "BLUE1-T7" in a monospace tag. */
export function TtpKey({ k, onClick }: TtpKeyProps): ReactElement {
  return onClick ? (
    <button type="button" className="ttp-key clickable" onClick={onClick} title={`Open ${k}`}>
      {k}
    </button>
  ) : (
    <span className="ttp-key">{k}</span>
  );
}
