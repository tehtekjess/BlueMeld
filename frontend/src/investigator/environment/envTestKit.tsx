// Test helpers for the Environment page: the page rendered with the recorded environment
// (test/fixtures/api/workspace-environment.json) inside the workspace's system panel, and uploads
// and map proposals in the API's shape (the demo records none).
import type { QueryClient } from "@tanstack/react-query";
import env from "../../test/fixtures/api/workspace-environment.json";
import hub from "../../test/fixtures/api/system-hub.json";
import releases from "../../test/fixtures/api/workspace-cop-releases.json";
import subnets from "../../test/fixtures/api/workspace-subnets.json";
import systems from "../../test/fixtures/api/workspace-systems.json";
import { makeMe, mockApi, nth, renderPage } from "../../test/render";
import type { Me, System } from "@shared/types";
import { SystemPanelProvider } from "../systems/SystemPanel";
import { EnvironmentPage } from "./EnvironmentPage";
import type { Environment, EnvUpload, MapProposal } from "./types";

/** The signed-in user's workspace. */
export const WS = nth(makeMe().workspaces, 0).id;
export const recordedEnv = env as unknown as Environment;
export const recordedSystems = systems as unknown as System[];

/** A recorded system by name. */
export function systemNamed(label: string): System {
  const s = recordedSystems.find((x) => x.label === label);
  if (!s) throw new Error(`No recorded system ${label}`);
  return s;
}

/** A recorded system's name, from its id. */
export function systemLabel(id: unknown): string {
  const s = recordedSystems.find((x) => x.id === id);
  if (!s) throw new Error(`No recorded system ${String(id)}`);
  return s.label;
}

/** The size of the uploaded CSV, in bytes. */
const CSV_BYTES = 2048;

/** An uploaded systems list for the workspace; `over` changes its status, kind, or target. */
export function upload(over: Partial<EnvUpload> = {}): EnvUpload {
  return {
    id: "upl_cmdb",
    filename: "cmdb.csv",
    size: CSV_BYTES,
    kind: "asset_list",
    status: "uploaded",
    target: "workspace",
    created_at: nth(recordedEnv.trusts, 0).created_at as string,
    error: null,
    proposal_summary: null,
    ...over,
  };
}

/** A proposal from a systems CSV: one new machine and one that is already a system. */
export function proposalOf(): MapProposal {
  const dc = systemNamed("DC-01");
  return {
    hosts: [
      { hostname: "NEW-SRV-01", ip: "10.9.1.10", role: "Jump host", subnet: "10.9.1.0/24", band: "blue" },
      {
        hostname: dc.label,
        ip: nth(dc.identifiers, 1).value,
        role: dc.role,
        subnet: dc.subnet?.cidr,
        band: dc.band,
        existing_system_id: dc.id,
      },
    ],
    subnets: [{ cidr: "10.9.1.0/24", name: "" }],
    links: [{ from: "NEW-SRV-01", to: dc.label }],
    summary: "2 machines, 1 subnets, 1 links proposed",
    source: "csv",
  };
}

export interface EnvironmentRender {
  api: ReturnType<typeof mockApi>;
  client: QueryClient;
}

/** The Environment page of the user's workspace, with the recorded environment, systems, and COP
 * releases (no duplicates); `routes` adds or replaces API routes. */
export function renderEnvironment(routes: Record<string, unknown> = {}, me: Me = makeMe()): EnvironmentRender {
  const api = mockApi({
    "GET /workspaces/:ws/environment": recordedEnv,
    "GET /workspaces/:ws/systems": recordedSystems,
    "GET /workspaces/:ws/systems/merge-suggestions": [],
    "GET /workspaces/:ws/cop/releases": releases,
    "GET /workspaces/:ws/environment/subnets": subnets,
    "GET /systems/:id": hub,
    ...routes,
  });
  const { client } = renderPage(
    <SystemPanelProvider wsId={WS}>
      <EnvironmentPage />
    </SystemPanelProvider>,
    { me, path: "/w/:wsId/environment", url: `/w/${WS}/environment` },
  );
  return { api, client };
}
