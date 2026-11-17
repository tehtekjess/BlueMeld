import type { ReactElement } from "react";
import { AlertTriangle } from "lucide-react";
import type { BriefVersion } from "@shared/types";

/** A published brief never changes; when reports it included now belong to another actor,
 * say so (the Fusion cell publishes a new brief to catch up). `full` is the callout on the brief
 * page; otherwise a one-line note. */
export function MovedFromBrief({ b, full }: { b: BriefVersion; full?: boolean }): ReactElement | null {
  const moved = b.moved ?? [];
  if (!moved.length) return null;
  const byActor = new Map<string, { name: string; keys: string[] }>();
  for (const m of moved)
    byActor.set(m.to.id, { name: m.to.name, keys: [...(byActor.get(m.to.id)?.keys ?? []), m.key] });
  const text = [...byActor.values()]
    .map((g) => `${g.keys.join(", ")} now ${g.keys.length === 1 ? "belongs" : "belong"} to ${g.name}`)
    .join("; ");
  if (!full)
    return (
      <div className="small mg-moved">
        <AlertTriangle size={12} /> Since moved: {text}
      </div>
    );
  return (
    <div className="callout callout-warn">
      <AlertTriangle size={16} />
      <div>
        <b>
          Since this brief was published,{" "}
          {moved.length === 1 ? "one of its reports was" : `${moved.length} of its reports were`} attributed to another
          actor.
        </b>
        <div>{text}. The brief itself is unchanged; a newer brief will reflect it.</div>
      </div>
    </div>
  );
}
