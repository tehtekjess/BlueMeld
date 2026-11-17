// Test helpers for the network map view: the recorded map, investigations and TTP reports, and a
// render of the view inside a workspace's system panel, with the URL shown. The d3 canvas is replaced
// by FakeMapCanvas (fakeMapCanvas.ts), which the test file mocks in:
//
//   vi.mock("@shared/map/NetworkCanvas", async () => ({ NetworkCanvas: (await import("./networkmap/fakeMapCanvasTestKit")).FakeMapCanvas }));
//   const { api, panel } = renderMap();
//   (await drawnCanvas()).rightClick(system("DC-01"));
import type { ReactElement } from "react";
import { useLocation } from "react-router-dom";
import { act } from "@testing-library/react";
import { vi } from "vitest";
import type { Investigation, MapData, MapLine, MapNode, Me } from "@shared/types";
import { mockApi, nth, renderPage } from "../../../test/render";
import mapFixture from "../../../test/fixtures/api/workspace-map.json";
import investigations from "../../../test/fixtures/api/workspace-investigations.json";
import ttpReports from "../../../test/fixtures/api/workspace-ttp-reports.json";
import replay from "../../../test/fixtures/api/workspace-replay.json";
import meInvestigator from "../../../test/fixtures/api/me-investigator.json";
import { qk } from "../../data";
import { SystemPanelContext, type SystemPanelApi } from "../../systems/context";
import { NetworkMapView } from "../NetworkMapView";
import { FakeMapCanvas } from "./fakeMapCanvasTestKit";

export { drawnCanvas, FakeMapCanvas } from "./fakeMapCanvasTestKit";

/** Lee Park, a lead of Blue team 1. */
export const me = meInvestigator as unknown as Me;
export const wsId = nth(me.workspaces, 0).id;
export const recordedInvestigations = investigations as unknown as Investigation[];
export const recordedTtps = ttpReports as unknown as { id: string; investigation_id: string }[];

/** A fresh copy of the recorded map: 20 systems, 8 events lines and 10 TTP report lines. */
export function recordedMap(): MapData {
  return structuredClone(mapFixture) as unknown as MapData;
}

/** The system of the recorded map with this name. */
export function system(label: string): MapNode {
  const n = recordedMap().nodes.find((x) => x.label === label);
  if (!n) throw new Error(`The map has no system ${label}`);
  return n;
}

/** The recorded map's lines of one layer. */
export function linesOf(layer: "ttp" | "events"): MapLine[] {
  return (recordedMap().lines ?? []).filter((l) => l.layer === layer);
}

/** Where the app is now, shown so a test can read it. */
export function Where(): ReactElement {
  const l = useLocation();
  return <output aria-label="Location">{l.pathname + l.search}</output>;
}

/** An answer for the map's route: `maps` in turn, one per load, and the last for every load after them. */
export function loadsInTurn(...maps: MapData[]): () => MapData | undefined {
  let loads = 0;
  return () => maps[Math.min(loads++, maps.length - 1)];
}

/** What the map view loads, answered with the recordings; `routes` add or replace answers. */
export function mapRoutes(routes: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    "GET /workspaces/:ws/map": recordedMap(),
    "GET /workspaces/:ws/ttp-reports": recordedTtps,
    "GET /workspaces/:ws/investigations": recordedInvestigations,
    "GET /replay": replay,
    ...routes,
  };
}

/** What a test of the map view gets: the API's calls, the system panel's mocks, the replay listener, and a live
 * update. */
export interface MapRender {
  api: ReturnType<typeof mockApi>;
  panel: SystemPanelApi;
  onReplayChange: ReturnType<typeof vi.fn>;
  /** Load the map again, as a live update from the workspace does; resolves once the new map has loaded. */
  updateLive: () => Promise<void>;
}

/** The map view as Lee (or `who`) sees it, inside a system panel whose actions are mocks, with the URL shown. */
export function renderMap(routes: Record<string, unknown> = {}, who: Me = me): MapRender {
  FakeMapCanvas.instances.length = 0;
  const api = mockApi(mapRoutes(routes));
  const panel: SystemPanelApi = { open: vi.fn(), close: vi.fn(), create: vi.fn() };
  const onReplayChange = vi.fn();
  const { client } = renderPage(
    <SystemPanelContext.Provider value={panel}>
      <NetworkMapView wsId={wsId} onReplayChange={onReplayChange} />
      <Where />
    </SystemPanelContext.Provider>,
    { me: who, path: "*", url: "/" },
  );
  const updateLive = (): Promise<void> => act(() => client.invalidateQueries({ queryKey: qk.map(wsId) }));
  return { api, panel, onReplayChange, updateLive };
}
