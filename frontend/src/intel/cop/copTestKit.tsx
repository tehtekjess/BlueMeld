// Test helpers for the Intel COP screens: the recorded COP samples, the Intel users who use them,
// the routes the COP page reads, a diagram upload (the demo records none), and a query for a form
// control by its visible field label.
import { within } from "@testing-library/react";
import { makeMe, nth, renderPage } from "../../test/render";
import copMap from "../../test/fixtures/api/intel-cop-map.json";
import copRelease from "../../test/fixtures/api/intel-cop-release.json";
import copReleases from "../../test/fixtures/api/intel-cop-releases.json";
import copSystems from "../../test/fixtures/api/intel-cop-systems.json";
import meIntelLead from "../../test/fixtures/api/me-intel-lead.json";
import workspaceSample from "../../test/fixtures/api/workspaces.json";
import type { CopLinkCandidate, CopRelease, CopSystem, MapData, Me, Workspace } from "@shared/types";
import { Cop } from "../Cop";
import type { Proposal, UploadRow } from "./proposal";

/** The Intel lead, with the demo's custom labels ("Fusion cell", "Blue teams"). */
export const lead = meIntelLead as unknown as Me;
/** An Intel analyst (not the lead), with the default labels. */
export const analyst = makeMe({ org_roles: ["intel"], apps: ["intel"], workspaces: [] });

export const map = copMap as unknown as MapData;
export const systems = copSystems as unknown as CopSystem[];
export const releases = copReleases as unknown as CopRelease[];
export const release = copRelease as unknown as CopRelease;
export const workspaces = workspaceSample as unknown as Workspace[];

/** The GETs the COP page and its dialogs make, answered with the recorded samples; `over` replaces
 * or adds routes. */
export function copRoutes(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    "GET /cop/map": map,
    "GET /cop/link-candidates": [],
    "GET /cop/systems": systems,
    "GET /cop/releases": releases,
    "GET /cop/releases/:id": release,
    "GET /workspaces": workspaces,
    ...over,
  };
}

/** Render the COP page at `url` ("/cop?tab=…") for `me`. */
export function renderCop(url = "/cop", me: Me = lead): ReturnType<typeof renderPage> {
  return renderPage(<Cop />, { me, path: "/cop", url });
}

/** The form control under a field's visible label (a Field's label sits beside its control). */
export function fieldControl(scope: HTMLElement, label: string): HTMLElement {
  const control = within(scope)
    .getByText(label, { selector: "label" })
    .parentElement?.querySelector<HTMLElement>("input, select, textarea");
  if (!control) throw new Error(`No control under the field "${label}"`);
  return control;
}

const existingSystem = nth(systems, 1);
const existingHost = nth(existingSystem.identifiers, 0).value;

/** The map agent's proposal for a diagram: a new hypervisor with a VM on it, linked to a system the
 * COP already has (matched by hostname, as the server matches), and one subnet. */
export const proposal: Proposal = {
  summary: "3 machines, 1 subnet, 2 links",
  hosts: [
    { hostname: "ESX-02", ip: "10.4.9.30", role: "Hypervisor", subnet: "10.4.9.0/24", band: "blue" },
    { hostname: "APP-01", ip: "10.4.9.31", role: "App server", subnet: "10.4.9.0/24", kind: "vm", runs_on: "ESX-02" },
    { hostname: existingHost, ip: "", role: "", band: "grey" },
  ],
  subnets: [{ cidr: "10.4.9.0/24", name: "App tier" }],
  links: [
    { from: "ESX-02", to: existingHost },
    { from: "APP-01", to: existingHost },
  ],
};

/** A diagram upload in `status` (GET /environment/uploads/{id}). The demo has none, so it is built
 * here in the API's shape. */
export function upload(status: UploadRow["status"], over: Partial<UploadRow> = {}): UploadRow {
  const ready = status === "proposal_ready";
  return {
    id: "upl_diagram_1",
    kind: "diagram",
    filename: "network-diagram.png",
    status,
    target: "cop",
    error: status === "failed" ? "The model could not read the image" : null,
    created_at: new Date().toISOString(),
    proposal_summary: ready ? (proposal.summary ?? null) : null,
    proposal: ready ? proposal : null,
    ...over,
  };
}

/** The label of the recorded COP system the proposal's third host updates. */
export const updatedSystemLabel = existingSystem.label;

type LinkCandidate = Extract<CopLinkCandidate, { kind: "link" }>;
type PromoteCandidate = Extract<CopLinkCandidate, { kind: "promote" }>;

/** A team system that matches COP system `cop` on its IP: the recorded system's `linked[n]`, as it
 * was before it was linked (the demo has no unlinked match). */
export function linkCandidate(cop: CopSystem, n = 0): LinkCandidate {
  const team = nth(cop.linked, n);
  return {
    kind: "link",
    system: {
      id: team.system_id,
      label: team.label,
      workspace_id: team.workspace_id,
      workspace_name: team.workspace_name,
      band: cop.band,
    },
    cop_system_id: cop.id,
    cop_system: { id: cop.id, label: cop.label },
    matched: cop.identifiers.filter((i) => i.type === "ip").map((i) => i.value),
  };
}

/** A value the team systems linked to `cop` share, as a promotion (the demo has none). */
export function promoteCandidate(cop: CopSystem, linked = cop.linked): PromoteCandidate {
  return {
    kind: "promote",
    type: "ip",
    value: nth(cop.identifiers, -1).value,
    systems: linked.map((l) => ({
      id: l.system_id,
      workspace_id: l.workspace_id,
      workspace_name: l.workspace_name,
      label: l.label,
      band: cop.band,
    })),
  };
}
