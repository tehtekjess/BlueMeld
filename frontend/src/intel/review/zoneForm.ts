// The Intel zone's form: what it edits, who may edit what, and the PATCH body of a save.
import type { AttributionConfidence, TTPReport, TTPStatus } from "@shared/types";
import type { ZoneBody } from "./data";

/** The fields of the Intel zone, as the form holds them ("" for none). */
export interface ZoneForm {
  threat_actor_id: string;
  attribution_confidence: AttributionConfidence;
  attribution_rationale: string;
  intel_assessment: string;
  tlp: string;
  management_text: string;
}

export type ZoneKey = keyof ZoneForm;

/** Statuses in which the Intel cell is reviewing the report (Management may have it). */
const UNDER_REVIEW: readonly TTPStatus[] = ["submitted", "intel_review", "external_review", "with_management"];
/** Fields sent as null when emptied. */
const NULL_WHEN_EMPTY: ReadonlySet<ZoneKey> = new Set<ZoneKey>(["threat_actor_id", "tlp"]);

/** The form as the server has the report. */
export function zoneOf(t: TTPReport): ZoneForm {
  return {
    threat_actor_id: t.threat_actor?.id || "",
    attribution_confidence: t.attribution_confidence,
    attribution_rationale: t.attribution_rationale || "",
    intel_assessment: t.intel_assessment || "",
    tlp: t.tlp || "",
    management_text: t.management_text || "",
  };
}

/** The fields whose value differs from `base`, in form order. */
export function changedKeys(form: ZoneForm, base: ZoneForm): ZoneKey[] {
  return (Object.keys(form) as ZoneKey[]).filter((k) => form[k] !== base[k]);
}

/** The PATCH body for the changed fields; the management text only when the user may finalize it. */
export function zoneChanges(form: ZoneForm, changed: ZoneKey[], canFinalize: boolean): ZoneBody {
  const body: ZoneBody = {};
  for (const k of changed) {
    if (k === "management_text" && !canFinalize) continue;
    body[k] = NULL_WHEN_EMPTY.has(k) ? form[k] || null : form[k];
  }
  return body;
}

/** What the signed-in user may do in the Intel zone. */
export interface ZoneRights {
  underReview: boolean;
  /** Edit the assessment and TLP: analysts until Management has it, the lead throughout the review. */
  canEdit: boolean;
  /** Once Management has the report, the actor moves only through Re-attribute (a new version). */
  canEditAttribution: boolean;
  managementHasIt: boolean;
  /** Only the Intel lead finalizes the management text. */
  canFinalize: boolean;
}

/** The user's rights on the report in its current status. */
export function zoneRights(t: TTPReport, isLead: boolean): ZoneRights {
  const underReview = UNDER_REVIEW.includes(t.raw_status);
  const withManagement = t.raw_status === "with_management";
  return {
    underReview,
    canEdit: (underReview && !withManagement) || (isLead && underReview),
    canEditAttribution: underReview && !withManagement,
    managementHasIt: withManagement || t.raw_status === "accepted",
    canFinalize: isLead && underReview,
  };
}
