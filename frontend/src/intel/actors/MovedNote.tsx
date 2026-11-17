import type { ReactElement } from "react";
import { AlertTriangle } from "lucide-react";
import { useLabels } from "@shared/auth";
import type { BriefVersion } from "@shared/types";

/** "K-1, K-2 now belong to X; K-3 now belongs to Y": the moved reports, grouped by new actor. */
function movedText(moved: NonNullable<BriefVersion["moved"]>): string {
  const byActor = new Map<string, { name: string; keys: string[] }>();
  for (const m of moved) {
    const g = byActor.get(m.to.id) ?? { name: m.to.name, keys: [] };
    g.keys.push(m.key);
    byActor.set(m.to.id, g);
  }
  return [...byActor.values()]
    .map((g) => `${g.keys.join(", ")} now ${g.keys.length === 1 ? "belongs" : "belong"} to ${g.name}`)
    .join("; ");
}

interface MovedNoteProps {
  v: BriefVersion;
  /** The callout form, for the brief's own dialog; a one-line note otherwise. */
  full?: boolean;
}

/** A published brief never changes; when reports it included have since moved to another
 * actor, say so and prompt a new brief. */
export function MovedNote({ v, full }: MovedNoteProps): ReactElement | null {
  const labels = useLabels();
  const moved = v.moved ?? [];
  if (!moved.length) return null;
  const text = movedText(moved);
  return full ? (
    <div className="callout callout-warn small">
      <AlertTriangle size={14} />
      <span>
        Since this brief was published, {moved.length} of its reports moved to another actor: {text}. Publish a new
        brief to bring {labels.management} up to date.
      </span>
    </div>
  ) : (
    <div className="moved-note">
      <AlertTriangle size={12} /> {moved.length} moved: {text}
    </div>
  );
}
