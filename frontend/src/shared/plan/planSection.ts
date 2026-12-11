// The Plan section in an investigation's Summary tab, which the line under its header leads to (SPEC 2.21).

/** The section's id. */
export const PLAN_SECTION_ID = "board-plan";

/** Open the Summary tab at its Plan section, once the tab has drawn. */
export function showPlanSection(openSummary: () => void): void {
  openSummary();
  requestAnimationFrame(() => document.getElementById(PLAN_SECTION_ID)?.scrollIntoView({ block: "start" }));
}
