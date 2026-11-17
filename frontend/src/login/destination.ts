// Where the sign-in page sends a user: the `?next=` path when it leads into an area they may
// open, else their only area. Navigation goes through `go` so tests can watch it.
import { APP_PATHS } from "@shared/auth";
import type { AppKey, Me } from "@shared/types";

const AREA_OF_SEGMENT: Record<string, AppKey> = {
  app: "investigator",
  intel: "intel",
  management: "management",
  gold: "gold",
  admin: "admin",
};
const ORDER: AppKey[] = ["investigator", "intel", "management", "gold", "admin"];

/** `?next=` when it is a same-site path into an area this user may open; otherwise null. */
export function allowedNext(me: Me, search: string): string | null {
  const next = new URLSearchParams(search).get("next");
  if (!next || !next.startsWith("/") || next.startsWith("//")) return null;
  const area = AREA_OF_SEGMENT[next.split("/")[1] ?? ""];
  return area && me.apps.includes(area) ? next : null;
}

/** Where to go without asking: an allowed `next`, or the user's only area. Null means show the
 * picker (several areas) or the "no areas" card (none). */
export function destination(me: Me, search: string): string | null {
  const next = allowedNext(me, search);
  if (next) return next;
  const [only, ...others] = ORDER.filter((a) => me.apps.includes(a));
  return only && !others.length ? APP_PATHS[only] : null;
}

/** Navigate to `url`; `replace` drops the sign-in page from the history. */
export function go(url: string, replace = false): void {
  if (replace) window.location.replace(url);
  else window.location.href = url;
}
