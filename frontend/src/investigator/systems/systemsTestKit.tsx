// Test helpers for the system panel: the recorded hub and workspace systems, a mocked API that
// serves them by id, and a render that mounts the panel the way the workspace layout does.
import type { ReactElement } from "react";
import { makeMe, mockApi, nth, renderPage, reply, type ApiCall } from "../../test/render";
import hubFixture from "../../test/fixtures/api/system-hub.json";
import eventsFixture from "../../test/fixtures/api/system-events.json";
import subnetsFixture from "../../test/fixtures/api/workspace-subnets.json";
import systemsFixture from "../../test/fixtures/api/workspace-systems.json";
import { HTTP_STATUS } from "@shared/api";
import type { Me, System, SystemHub } from "@shared/types";
import { useSystemPanel, type SystemSeed } from "./context";
import { SystemPanelProvider } from "./SystemPanel";

/** The workspace the panel is rendered in (the test user's first). */
export const WS = nth(makeMe().workspaces, 0).id;
/** The recorded hub: a finance workstation with two identifiers, one investigation and three TTP reports. */
export const recordedHub = hubFixture as unknown as SystemHub;
/** The recorded workspace systems. */
export const recordedSystems = systemsFixture as unknown as System[];
export const recordedEvents = eventsFixture;
export const recordedSubnets = subnetsFixture;

/** A recorded workspace system by name. */
export function systemNamed(label: string): System {
  const s = recordedSystems.find((x) => x.label === label);
  if (!s) throw new Error(`No recorded system is named ${label}`);
  return s;
}

/** A workspace system as the hub returns it: nothing on it yet unless `over` says so. */
export function hubOf(s: System, over: Partial<SystemHub> = {}): SystemHub {
  return {
    ...s,
    requested_id: s.id,
    runs_on: null,
    guests: [],
    investigations: [],
    event_count: 0,
    ttp_reports: [],
    ...over,
  };
}

/**
 * Serve `hubs` by the id they were asked for (`requested_id`: a merged system's id serves its
 * survivor; any other id is a 404), the recorded events, the workspace's systems and subnets;
 * `routes` add to or override them.
 */
export function mockSystemsApi(hubs: SystemHub[], routes: Record<string, unknown> = {}): ReturnType<typeof mockApi> {
  return mockApi({
    "GET /systems/:id": (_call: ApiCall, p: Record<string, string>) =>
      hubs.find((h) => h.requested_id === p.id) ?? reply(HTTP_STATUS.notFound, { detail: "System not found" }),
    "GET /systems/:id/events": eventsFixture,
    "GET /workspaces/:ws/environment/subnets": subnetsFixture,
    "GET /workspaces/:ws/systems": systemsFixture,
    ...routes,
  });
}

/** A workspace page's button that opens the "new system" form with `seed`. */
function NewSystemButton({ seed }: { seed?: SystemSeed }): ReactElement {
  const panel = useSystemPanel();
  return (
    <button type="button" onClick={() => panel.create(seed)}>
      New system
    </button>
  );
}

/** Mount the system panel on a workspace page, with `open` (a system id) open in it. */
export function renderPanel(opts: { open?: string; seed?: SystemSeed; me?: Me } = {}): ReturnType<typeof renderPage> {
  const url = opts.open ? `/w/${WS}?system=${opts.open}` : `/w/${WS}`;
  return renderPage(
    <SystemPanelProvider wsId={WS}>
      <NewSystemButton seed={opts.seed} />
    </SystemPanelProvider>,
    { path: "/w/:wsId", url, me: opts.me },
  );
}
