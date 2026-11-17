// Badge classes for action-request and version states.

/** The badge class for an action request's status. */
export function arStatusClass(status: string): string {
  if (status === "executed") return "badge-ok";
  if (["failed", "denied", "declined"].includes(status)) return "badge-danger";
  if (status === "returned") return "badge-warn";
  if (status === "approved") return "badge-info";
  if (status === "endorsed") return "badge-intel";
  return "badge-accent";
}

/** The badge class for a version's state. */
export function versionStateClass(state: string): string {
  if (state === "accepted") return "badge-ok";
  if (state === "pending") return "badge-info";
  if (state === "recalled") return "badge-danger";
  if (state === "superseded") return "badge-outline";
  return "badge-warn";
}
