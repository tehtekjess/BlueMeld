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

/** The ticks of a checklist over what is `linked` now, of what it `offers`, once that is known. They follow both as
 * someone else changes the plan meanwhile, but for the ones the reader has changed, so that saving changes those alone;
 * a tick for what isn't offered any more is none. */
export function useLinkPicks(linked: readonly string[], offers: readonly { id: string }[] | undefined): LinkPicks {
  const [picked, setPicked] = useState<ReadonlyMap<string, boolean>>(new Map());
  const there = (id: string): boolean => linked.includes(id) || (offers?.some((x) => x.id === id) ?? true);
  const chosen = new Set([...linked, ...picked.keys()].filter((id) => (picked.get(id) ?? true) && there(id)));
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
