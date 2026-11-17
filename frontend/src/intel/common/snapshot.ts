import type { TTPSnapshot } from "@shared/types";

/** Management sees evidence metadata only for items marked management-visible, and never raw
 * evidence text (mirrors backend reports/router.management_snapshot). */
export function managementSnapshot(snap: TTPSnapshot): TTPSnapshot {
  return {
    ...snap,
    evidence: snap.evidence.filter((e) => e.management_visible && !e.tombstoned).map((e) => ({ ...e, text: null })),
  };
}
