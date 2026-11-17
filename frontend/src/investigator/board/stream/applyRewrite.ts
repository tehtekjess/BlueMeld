// "Use this draft": apply a coach rewrite card's draft where it belongs.
import { api } from "@shared/api";
import { metaString } from "@shared/board/cardMeta";
import type { Card } from "@shared/types";

/** The investigation fields a coach draft can replace. */
const INVESTIGATION_FIELDS: readonly string[] = ["management_summary", "summary", "assessment"];

/** What applying a draft does: the request, and what to say when it worked. */
export interface RewriteTarget {
  apply: () => Promise<unknown>;
  done: string;
}

/** Where the coach draft on card `c` goes: an event's management text, a TTP report's
 * management text, or one of the investigation's own fields. Null for a target this board does
 * not know (nothing to apply the draft to). */
export function rewriteTarget(c: Card, invId: string): RewriteTarget | null {
  const draft = metaString(c.meta, "draft");
  const target = metaString(c.meta, "target") ?? "";
  const eventId = metaString(c.meta, "event_id");
  const ttpId = metaString(c.meta, "ttp_report_id");
  if (target === "event" && eventId)
    return {
      apply: () => api.patch(`/events/${eventId}`, { description_management: draft }),
      done: "Draft applied to the event",
    };
  if (target === "ttp_management_text" && ttpId)
    return {
      apply: () => api.patch(`/ttp-reports/${ttpId}`, { management_text: draft }),
      done: "Draft applied to the TTP report",
    };
  if (INVESTIGATION_FIELDS.includes(target))
    return {
      apply: () => api.patch(`/investigations/${invId}`, { [target]: draft }),
      done: "Draft applied; edit it further in the Summary tab",
    };
  return null;
}
