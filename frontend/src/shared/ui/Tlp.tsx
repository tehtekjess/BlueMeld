import type { ReactElement } from "react";
import { kebab } from "./cx";

/** A TLP marking ("TLP:AMBER+STRICT") in its standard colour; nothing when there is no marking. */
export function Tlp({ tlp }: { tlp: string | null | undefined }): ReactElement | null {
  if (!tlp) return null;
  return <span className={`tlp tlp-${kebab(tlp)}`}>TLP:{tlp}</span>;
}
