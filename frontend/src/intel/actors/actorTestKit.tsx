// Test helpers for the Intel actor pages: the recorded catalog and actor, the Intel lead and an
// analyst of the same cell, and a render of the actor page with its usual API.
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { makeMe, mockApi, renderPage } from "../../test/render";
import { ActorPage } from "../ActorPage";
import intelActor from "../../test/fixtures/api/intel-actor.json";
import meIntelLead from "../../test/fixtures/api/me-intel-lead.json";
import threatActors from "../../test/fixtures/api/threat-actors.json";
import workspaces from "../../test/fixtures/api/workspaces.json";
import type { ActorProfile, Me, ThreatActor } from "@shared/types";

/** The demo's Intel lead (RED clearance; the org calls its Intel cell "Fusion cell"). */
export const lead = meIntelLead as unknown as Me;

/** An analyst in the same cell: no lead role, the default AMBER clearance. */
export const analyst: Me = makeMe({
  org: lead.org,
  org_roles: ["intel"],
  roles: ["intel"],
  apps: ["intel"],
  workspaces: [],
});

/** The recorded catalog: the default "Unknown actor", a curated cluster and a team proposal. */
export const catalog = threatActors as unknown as ThreatActor[];

function only(test: (a: ThreatActor) => boolean, what: string): ThreatActor {
  const found = catalog.find(test);
  if (!found) throw new Error(`The recorded catalog has no ${what}`);
  return found;
}

export const unknownActor = only((a) => a.is_default, "default actor");
export const proposedActor = only((a) => a.curation === "proposed", "team proposal");
export const curatedActor = only((a) => a.curation === "curated" && !a.is_default, "curated actor");

/** The recorded profile of the curated actor (INVOICE SPIDER): reports, brief and one published brief. */
export const profile = intelActor as unknown as ActorProfile;

/** A profile for one of the catalog's other actors, as the page receives it before anything is
 * attributed, briefed or published. */
function bareProfile(a: ThreatActor): ActorProfile {
  return { ...profile, ...a, description: "", ttp_reports: [], brief: null, brief_versions: [] };
}

export const unknownProfile = bareProfile(unknownActor);
export const proposedProfile = bareProfile(proposedActor);

export { workspaces };

/** Escape a name (with brackets and dots) for use in a RegExp. */
export function rx(text: string): RegExp {
  return new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
}

interface ActorPageOptions {
  me?: Me;
  /** Routes that add to or override the defaults. */
  routes?: Record<string, unknown>;
  /** The id in the URL, when it is not the profile's (a merged actor). */
  id?: string;
}

/** Render `/actors/:id` for `actor`, with the actor, the catalog and the workspaces mocked. */
export function renderActorPage(
  actor: ActorProfile,
  opts: ActorPageOptions = {},
): ReturnType<typeof renderPage> & { api: ReturnType<typeof mockApi> } {
  const api = mockApi({
    "GET /threat-actors/:id": actor,
    "GET /threat-actors": catalog,
    "GET /workspaces": workspaces,
    ...opts.routes,
  });
  const view = renderPage(<ActorPage />, {
    me: opts.me ?? lead,
    path: "/actors/:id",
    url: `/actors/${opts.id ?? actor.id}`,
  });
  return { api, ...view };
}

/** Wait for the actor page, then open one of its tabs. */
export async function openTab(actor: ActorProfile, tab: RegExp | string): Promise<void> {
  await screen.findByRole("heading", { name: rx(actor.name) });
  await userEvent.click(screen.getByRole("tab", { name: tab }));
}
