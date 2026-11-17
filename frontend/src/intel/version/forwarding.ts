// Where a forward from the version check goes, and what the page says about it.
import type { Version, VersionDraft } from "@shared/types";

/** The external stage a forward goes to, when it creates no version; null otherwise. */
export function externalStage(d: VersionDraft): VersionDraft["next_stage"] {
  return !d.creates_version && d.next_stage ? d.next_stage : null;
}

/** The forward button: into Management (or as the last stage) a forward creates vN; into an
 * external stage it creates no version. */
export function forwardLabel(d: VersionDraft): string {
  const external = externalStage(d);
  if (external) return `Forward to ${external.label}`;
  return d.next_stage ? `Forward as v${d.next_number}` : `Accept as v${d.next_number}`;
}

/** Why the forward button is disabled, if it is. */
export function forwardTitle(canForward: boolean, blocking: number, cell: string): string | undefined {
  if (!canForward) return `The report is not with the ${cell}`;
  return blocking ? "Clear the version check first" : undefined;
}

/** The toast after a forward from the version check. */
export function forwardedText(version: Version | null, d: VersionDraft, management: string): string {
  return forwardedTo(version, !d.next_stage, d.next_stage?.label, management);
}

/** The toast after a forward: to an external stage (no version, `stageLabel` when known), into Management as
 * vN, or accepted as vN when the Intel cell was the last stage (`accepted`). */
export function forwardedTo(
  version: Version | null,
  accepted: boolean,
  stageLabel: string | undefined,
  management: string,
): string {
  if (!version) return `Forwarded to ${stageLabel || "the next stage"}`;
  return accepted ? `Accepted as v${version.number}` : `Forwarded to ${management} as v${version.number}`;
}
