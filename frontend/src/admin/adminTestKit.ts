// Test helpers for the admin pages: the recorded admin user and organization, and ways to reach the
// controls a user finds by reading the form (the admin forms' field labels sit above their controls
// without being tied to them).
import { screen, within } from "@testing-library/react";
import { nth, type ApiCall } from "../test/render";
import meAdmin from "../test/fixtures/api/me-admin.json";
import orgFixture from "../test/fixtures/api/admin-organization.json";
import type { Me } from "@shared/types";
import type { AdminOrg } from "./data";

/** The recorded admin (me-admin.json). */
export const me = meAdmin as unknown as Me;
/** The recorded organization settings (admin-organization.json). */
export const org = orgFixture as unknown as AdminOrg;

/** The admin with the organization's display labels replaced by `labels` (blank ones fall back to defaults). */
export function withLabels(labels: Record<string, string>): Me {
  return { ...me, org: { ...me.org, labels: { ...me.org.labels, ...labels } } };
}

/** The input, select or textarea under the field whose label reads `label`. */
export function control(label: string, container: HTMLElement = document.body): HTMLElement {
  const field = within(container).getByText(label, { selector: "label" }).closest(".field");
  const el = field?.querySelector<HTMLElement>("input, select, textarea");
  if (!el) throw new Error(`No control under the label "${label}"`);
  return el;
}

/** The hidden file input a FileButton opens (a file input has no role to find it by). */
export function fileInput(): HTMLInputElement {
  const el = document.querySelector<HTMLInputElement>('input[type="file"]');
  if (!el) throw new Error("The page has no file input");
  return el;
}

/** The open dialog. */
export function dialog(): HTMLElement {
  return screen.getByRole("dialog");
}

/** The JSON body of a recorded call (a test casts it further when it needs a nested shape). */
export function bodyOf(call: ApiCall | undefined): Record<string, unknown> {
  if (!call) throw new Error("The call was not made");
  return call.body as Record<string, unknown>;
}

/** Wait for the toast that says `text`. Toasts outlive a test by a few seconds, so one from an earlier
 * test may show beside it; this finds the newest. */
export async function findToast(text: string | RegExp): Promise<HTMLElement> {
  return nth(await within(screen.getByRole("status")).findAllByText(text), -1);
}
