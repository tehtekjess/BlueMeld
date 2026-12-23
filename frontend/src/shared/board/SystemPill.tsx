// A system as a pill in its band's colour; clickable when it opens the system.
import type { ReactElement } from "react";
import type { SystemRef } from "../types";

export interface SystemPillProps {
  s: Pick<SystemRef, "label" | "band"> & { system_id?: string };
  onClick?: () => void;
  title?: string;
}

export function SystemPill({ s, onClick, title }: SystemPillProps): ReactElement {
  if (!onClick)
    return (
      <span className={`node-pill band-${s.band}`} title={title || s.label}>
        {s.label}
      </span>
    );
  return (
    <button
      type="button"
      className={`node-pill band-${s.band} clickable`}
      onClick={onClick}
      title={title || `Open ${s.label}`}
    >
      {s.label}
    </button>
  );
}
