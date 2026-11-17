// Test helpers for the Intel bulletin pages: the recorded bulletin and its draft and scheduled
// variants, the reports and techniques the composer reads, and a render of the composer.
import { screen } from "@testing-library/react";
import { makeMe, mockApi, renderPage, type ApiCall } from "../../test/render";
import { BulletinComposer } from "../BulletinComposer";
import bulletinSample from "../../test/fixtures/api/intel-bulletin.json";
import meIntelLead from "../../test/fixtures/api/me-intel-lead.json";
import acceptedReports from "../../test/fixtures/api/intel-ttp-reports-accepted.json";
import techniqueSample from "../../test/fixtures/api/techniques.json";
import workspaceSample from "../../test/fixtures/api/workspaces.json";
import type { Bulletin, IntelTTPRow, Me, Technique, Workspace } from "@shared/types";
import type { BulletinBody } from "./form";

/** The demo's Intel lead; the org calls bulletins "Advisories" and its teams "Blue teams". */
export const lead = meIntelLead as unknown as Me;

/** An analyst of the same cell (no lead role). */
export const analyst: Me = makeMe({
  org: lead.org,
  org_roles: ["intel"],
  roles: ["intel"],
  apps: ["intel"],
  workspaces: [],
});

export const workspaces = workspaceSample as Workspace[];
export const techniques = techniqueSample as Technique[];
export const reports = acceptedReports as unknown as IntelTTPRow[];

/** The recorded bulletin: published to every team, with techniques and three indicators. */
export const published = bulletinSample as unknown as Bulletin;

/** The recorded bulletin as a draft (never published or delivered). */
export const draft: Bulletin = {
  ...published,
  id: `${published.id}_draft`,
  status: "draft",
  published_at: null,
  published_by_name: null,
  delivered_to: [],
};

/** The recorded bulletin scheduled for a later release. */
export const scheduled: Bulletin = {
  ...draft,
  id: `${published.id}_scheduled`,
  status: "scheduled",
  scheduled_for: "2026-10-05T09:30:00Z",
};

/** ATT&CK techniques whose ID or name contains the search, as GET /techniques?q= answers. */
export function searchTechniques(call: ApiCall): Technique[] {
  const q = (call.query.get("q") ?? "").toLowerCase();
  return techniques.filter((t) => `${t.attack_id} ${t.name}`.toLowerCase().includes(q));
}

/** The bulletin a create or update returns: the saved body on top of `base`. */
export function savedFrom(base: Bulletin): (call: ApiCall) => Bulletin {
  return (call) => ({ ...base, ...(call.body as BulletinBody) });
}

/** The body of the `index`th call to `route` (negative counts from the end). */
export function bodyOf(api: ReturnType<typeof mockApi>, route: string, index = -1): BulletinBody {
  const call = api.called(route).at(index);
  if (!call) throw new Error(`No call to ${route}`);
  return call.body as BulletinBody;
}

interface ComposerOptions {
  me?: Me;
  /** Routes that add to or override the defaults. */
  routes?: Record<string, unknown>;
}

/** Render the composer for `bulletin`, or for a new one (`/bulletins/new`) when it is null. */
export function renderComposer(
  bulletin: Bulletin | null,
  opts: ComposerOptions = {},
): ReturnType<typeof renderPage> & { api: ReturnType<typeof mockApi> } {
  const api = mockApi({
    "GET /intel/bulletins/:id": bulletin,
    "PATCH /intel/bulletins/:id": savedFrom(bulletin ?? draft),
    "POST /intel/bulletins": savedFrom(draft),
    "GET /workspaces": workspaces,
    "GET /techniques": searchTechniques,
    "GET /intel/ttp-reports": reports,
    "GET /intel/iocs": [],
    ...opts.routes,
  });
  const view = renderPage(<BulletinComposer />, {
    me: opts.me ?? lead,
    path: bulletin ? "/bulletins/:bid" : "/bulletins/new",
    url: bulletin ? `/bulletins/${bulletin.id}` : "/bulletins/new",
  });
  return { api, ...view };
}

/** Wait until the composer shows `bulletin`'s title. */
export async function composerReady(bulletin: Bulletin): Promise<void> {
  await screen.findByRole("heading", { name: bulletin.title });
}
