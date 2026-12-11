// What a checklist of links shows ticked while it is being changed (SPEC 2.21).
import { useState } from "react";

/** What to link and what to unlink, by id, as it is sent. */
export interface LinkChange {
  add: string[];
  remove: string[];
}

export interface LinkPicks {
  /** What is ticked: what is linked, with what the reader has ticked and unticked. */
  chosen: ReadonlySet<string>;
  choose: (next: ReadonlySet<string>) => void;
  /** What saving it would link and unlink. */
  change: LinkChange;
  /** It would change something. */
  changed: boolean;
}

/** The ticks of a checklist over what is `linked` now. They follow it as someone else changes the links meanwhile, but
 * for the ones the reader has changed, so that saving changes those alone. */
export function useLinkPicks(linked: readonly string[]): LinkPicks {
  const [picked, setPicked] = useState<ReadonlyMap<string, boolean>>(new Map());
  const chosen = new Set([...linked, ...picked.keys()].filter((id) => picked.get(id) ?? true));
  const change = {
    add: [...chosen].filter((id) => !linked.includes(id)),
    remove: linked.filter((id) => !chosen.has(id)),
  };
  return {
    chosen,
    choose: (next) => {
      const now = new Map(picked);
      for (const id of [...chosen, ...next]) if (chosen.has(id) !== next.has(id)) now.set(id, next.has(id));
      setPicked(now);
    },
    change,
    changed: change.add.length + change.remove.length > 0,
  };
}
