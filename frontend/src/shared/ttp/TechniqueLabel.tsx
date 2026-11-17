import type { ReactElement } from "react";
import { Crosshair } from "lucide-react";
import type { TechniqueRef } from "../types";
import { tacticLabel } from "../format";

export interface TechniqueLabelProps {
  /** The technique; or give its ATT&CK ID and name separately. */
  t?: TechniqueRef | null;
  attackId?: string | null;
  name?: string | null;
  /** A tactic to show after the name. */
  tactic?: string | null;
}

/** An ATT&CK technique as "T1566.001 Spearphishing Attachment", with its plain-language gloss as
 * the title; says so when there is no technique yet. */
export function TechniqueLabel({ t, attackId, name, tactic }: TechniqueLabelProps): ReactElement {
  const id = t?.id || attackId;
  const nm = t?.name || name;
  if (!id) return <span className="muted">No technique yet</span>;
  return (
    <span className="technique-label" title={t?.gloss || undefined}>
      <Crosshair size={12} />
      <span className="mono">{id}</span> {nm}
      {tactic && <span className="muted small"> · {tacticLabel(tactic)}</span>}
    </span>
  );
}
