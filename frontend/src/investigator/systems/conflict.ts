// The 409 an identifier gets when it already names another system.
import { errorDetail, HTTP_STATUS } from "@shared/api";
import type { SystemConflict } from "@shared/types";

type ConflictDetail = Partial<SystemConflict> & { other?: SystemConflict["system"] };

/** An identifier that already names another system (`other`), which the user may merge. */
export type IdentifierConflict = SystemConflict & { other: { id: string; label: string } };

/** The 409 body when an identifier already names another system (the API calls the other
 * system `system`; the shared type calls it `other`); null for any other error. */
export function conflictOf(e: unknown): IdentifierConflict | null {
  const d = errorDetail(e, HTTP_STATUS.conflict) as ConflictDetail | null;
  const other = d?.other ?? d?.system;
  if (d?.offer !== "merge" || !other?.id) return null;
  return { ...(d as SystemConflict), other };
}
