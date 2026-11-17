import type { ReactElement } from "react";
import { actorColor } from "@shared/format";
import type { ThreatActor } from "@shared/types";
import { cx } from "@shared/ui/cx";

interface ActorTitleProps {
  a: Pick<ThreatActor, "id" | "name" | "is_default">;
  size?: "lg" | "md";
}

/** An actor's name with its colour dot. */
export function ActorTitle({ a, size = "lg" }: ActorTitleProps): ReactElement {
  return (
    <span className={cx("mg-actor-title", size)}>
      <span className="actor-dot" style={{ background: actorColor(a.id, a.is_default) }} />
      {a.name}
    </span>
  );
}
