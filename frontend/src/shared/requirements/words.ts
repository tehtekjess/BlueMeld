import type { Requirement, RequirementStatus } from "@shared/types";

/** The starting points the add dialog offers: what Management usually needs to know first (SPEC 2.19). */
export const STARTERS: readonly { text: string; why: string }[] = [
  {
    text: "Is data leaving the network?",
    why: "Whether to notify the regulator, the customer or the people affected.",
  },
  { text: "Is the actor still active?", why: "Whether containment is working, and when to start recovery." },
  { text: "How did they get in?", why: "Which control to fix first, so they can't come back the same way." },
  { text: "Which accounts and hosts are affected?", why: "Which passwords to reset and which machines to rebuild." },
];

/** How sure the Intel cell is of an answer. */
export const CONFIDENCES = ["low", "medium", "high"] as const;

/** A confidence as a person reads it: "High confidence". */
export function confidenceLabel(c: string | null): string {
  return c ? `${c.charAt(0).toUpperCase()}${c.slice(1)} confidence` : "";
}

/** Where a requirement stands, in words; an answered one opened again is waiting for a fresh answer. */
export function statusLabel(r: { status: RequirementStatus; answer?: Requirement["answer"] }): string {
  if (r.status === "answered") return "Answered";
  if (r.status === "closed") return "Closed";
  if (r.status === "suggested") return "Waiting for approval";
  return r.answer ? "Needs a fresh answer" : "Open";
}

/** The badge class for a requirement's status. */
export function statusBadge(status: RequirementStatus): string {
  if (status === "answered") return "badge badge-ok";
  if (status === "closed") return "badge";
  if (status === "suggested") return "badge badge-accent";
  return "badge badge-warn";
}
