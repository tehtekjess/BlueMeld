import type { ReactElement } from "react";
import { UserRound } from "lucide-react";

/** Who did something, and when (local time); nothing without a name. */
export function UserLine({ name, at }: { name: string | null | undefined; at?: string | null }): ReactElement | null {
  if (!name) return null;
  return (
    <span className="row small muted" style={{ gap: 4 }}>
      <UserRound size={12} /> {name}
      {at && <span className="faint">· {new Date(at).toLocaleString()}</span>}
    </span>
  );
}
