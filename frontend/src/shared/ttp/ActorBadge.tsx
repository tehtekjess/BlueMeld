import type { ReactElement, ReactNode } from "react";
import type { ActorRef, AttributionConfidence } from "../types";
import { actorColor, ATTRIBUTION_LABEL } from "../format";
import { cx } from "../ui/cx";

export interface ActorBadgeProps {
  actor: ActorRef | null | undefined;
  /** How sure the attribution is; shown unless unknown or the actor is the default one. */
  confidence?: AttributionConfidence | null;
  /** Makes the badge a button that opens the actor. */
  onClick?: () => void;
  size?: "sm" | "md";
}

/** A threat actor with its colour dot, a "proposed" mark until curated, and the attribution
 * confidence; "No actor" when there is none. */
export function ActorBadge({ actor, confidence, onClick, size = "md" }: ActorBadgeProps): ReactElement {
  if (!actor) return <span className="muted small">No actor</span>;
  const color = actorColor(actor.id, actor.is_default);
  const body: ReactNode = (
    <>
      <span className="actor-dot" style={{ background: color }} />
      <span className="actor-name">{actor.name}</span>
      {actor.curation === "proposed" && (
        <span className="badge badge-outline" title="Proposed by a team; not curated into the catalog yet">
          proposed
        </span>
      )}
      {confidence && confidence !== "unknown" && !actor.is_default && (
        <span className="actor-conf">{ATTRIBUTION_LABEL[confidence]}</span>
      )}
    </>
  );
  return onClick ? (
    <button
      type="button"
      className={cx("actor-badge", "clickable", size === "sm" && "sm")}
      onClick={onClick}
      title={`Open ${actor.name}`}
    >
      {body}
    </button>
  ) : (
    <span className={cx("actor-badge", size === "sm" && "sm")}>{body}</span>
  );
}
