// Test helpers for the Intel review screens (the queue, a report's review, the version check, the
// versions, and a team's board): the recorded Intel lead and an analyst, the lookups the shared
// Intel parts load, a reply that never comes (to hold a page on its loading state), and queries for
// a toast and for a form control by its visible field label.
import { screen, waitFor, within } from "@testing-library/react";
import { makeMe } from "../test/render";
import actorSample from "../test/fixtures/api/threat-actors.json";
import cannedSample from "../test/fixtures/api/intel-canned-questions.json";
import meIntelLead from "../test/fixtures/api/me-intel-lead.json";
import workspaceSample from "../test/fixtures/api/workspaces.json";
import type { Me } from "@shared/types";

/** The Intel lead (clearance RED), with the demo's custom labels ("Fusion cell", "Blue teams"). */
export const lead = meIntelLead as unknown as Me;

/** An Intel analyst (not the lead), with the default labels and AMBER clearance. */
export const analyst: Me = makeMe({ org_roles: ["intel"], apps: ["intel"], workspaces: [] });

/** The lookups the Intel pages' shared parts read: workspaces, the actor catalog, canned questions. */
export const lookups: Readonly<Record<string, unknown>> = {
  "GET /workspaces": workspaceSample,
  "GET /threat-actors": actorSample,
  "GET /intel/canned-questions": cannedSample,
};

/** A route answer that never arrives, so the page stays on its loading state. */
export function never(): Promise<never> {
  return new Promise<never>(() => undefined);
}

/** The newest toast, once it says `text` (toasts appear in the page's status region, newest last).
 * Toasts outlive a test by a few seconds and a later test's region may show them again, so only
 * the newest one counts as this test's. */
export function findToast(text: string | RegExp): Promise<HTMLElement> {
  return waitFor(() => {
    const newest = screen.getByRole("status").lastElementChild;
    const said = newest?.textContent ?? "";
    const matches = typeof text === "string" ? said === text : text.test(said);
    if (!(newest instanceof HTMLElement) || !matches)
      throw new Error(`The newest toast says "${said}", not "${String(text)}"`);
    return newest;
  });
}

/** The form control under a field's visible label (a Field's label sits beside its control). */
export function fieldControl(scope: HTMLElement, label: string | RegExp): HTMLElement {
  const control = within(scope)
    .getByText(label, { selector: "label" })
    .parentElement?.querySelector<HTMLElement>("input, select, textarea");
  if (!control) throw new Error(`No control under the field "${String(label)}"`);
  return control;
}
