// What a COP release delivered to this workspace still needs: an import, or nothing.
import type { WorkspaceRelease } from "@shared/types";

/** A release needs attention when it was never imported or an import would change something. */
export function needsImport(r: WorkspaceRelease): boolean {
  const p = r.pending;
  return !r.imported_at || !!(p && p.new + p.changed > 0);
}

/** What an import would bring ("3 new, 1 changed"), for the notice and the release list. */
export function pendingSummary(r: WorkspaceRelease): string {
  const p = r.pending;
  if (!p) return "not imported yet";
  const parts = [p.new && `${p.new} new`, p.changed && `${p.changed} changed`].filter(Boolean);
  return parts.length ? parts.join(", ") : "nothing new; not imported yet";
}

/** The session-storage key that hides the notice for this release until it has more to import. */
export function dismissKey(r: WorkspaceRelease): string {
  const p = r.pending;
  return `bluemeld.cop.dismiss.${r.id}.${p ? `${p.new}.${p.changed}` : "x"}`;
}
