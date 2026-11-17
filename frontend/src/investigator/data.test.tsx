import { describe, expect, it } from "vitest";
import type { ReactNode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, type UseQueryResult } from "@tanstack/react-query";
import { MeProvider } from "@shared/MeProvider";
import { makeMe, mockApi, nth } from "../test/render";
import workspaces from "../test/fixtures/api/workspaces.json";
import board from "../test/fixtures/api/investigation.json";
import cards from "../test/fixtures/api/investigation-cards.json";
import events from "../test/fixtures/api/investigation-events.json";
import observables from "../test/fixtures/api/investigation-observables.json";
import evidence from "../test/fixtures/api/investigation-evidence.json";
import boardTtps from "../test/fixtures/api/investigation-ttp-reports.json";
import ttpReport from "../test/fixtures/api/ttp-report.json";
import wsTtps from "../test/fixtures/api/workspace-ttp-reports.json";
import adjacent from "../test/fixtures/api/investigation-adjacent.json";
import actionRequests from "../test/fixtures/api/investigation-action-requests.json";
import systems from "../test/fixtures/api/workspace-systems.json";
import hub from "../test/fixtures/api/system-hub.json";
import mergeSuggestions from "../test/fixtures/api/workspace-merge-suggestions.json";
import obsIndex from "../test/fixtures/api/workspace-observable-index.json";
import actors from "../test/fixtures/api/threat-actors.json";
import templates from "../test/fixtures/api/intel-ttp-templates.json";
import releases from "../test/fixtures/api/workspace-cop-releases.json";
import techniques from "../test/fixtures/api/techniques.json";
import actionTypes from "../test/fixtures/api/action-types.json";
import investigations from "../test/fixtures/api/workspace-investigations.json";
import map from "../test/fixtures/api/workspace-map.json";
import systemEvents from "../test/fixtures/api/system-events.json";
import subnets from "../test/fixtures/api/workspace-subnets.json";
import copDiff from "../test/fixtures/api/workspace-cop-diff.json";
// shared with the backend (backend/tests/timestamp_vectors.json, a byte-identical copy)
import timestampVectors from "./timestamp_vectors.json";
import {
  boardHref,
  evidenceHref,
  hasTimestamp,
  ttpHref,
  useActionRequests,
  useActionTypes,
  useAdjacent,
  useBoard,
  useCards,
  useCopDiff,
  useCopReleases,
  useEvents,
  useEvidence,
  useInvalidateBoard,
  useInvalidateSystems,
  useInvestigations,
  useKnownIndex,
  useMap,
  useMergeSuggestions,
  useObservables,
  useSubnets,
  useSystem,
  useSystemEvents,
  useSystems,
  useTechniques,
  useTemplates,
  useThreatActors,
  useTTPReport,
  useTTPReports,
  useWorkspaces,
  useWorkspaceTTPs,
} from "./data";

const ws = nth(workspaces, 0).id;
const inv = board.investigation.id;
const release = nth(releases, 0).id;

/** A query hook called as a page would, with what it should ask for and get. */
interface Query {
  name: string;
  use: () => UseQueryResult;
  path: string;
  body: unknown;
}

/** Run a hook inside the providers a bundle uses, with a fresh data cache. */
function run<T>(hook: () => T) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MeProvider me={makeMe()} client={client}>
      {children}
    </MeProvider>
  );
  return renderHook(hook, { wrapper });
}

describe("investigator queries", () => {
  it.each([
    { name: "useWorkspaces", use: () => useWorkspaces(), path: "/workspaces", body: workspaces },
    { name: "useBoard", use: () => useBoard(inv), path: `/investigations/${inv}`, body: board },
    { name: "useCards", use: () => useCards(inv), path: `/investigations/${inv}/cards`, body: cards },
    { name: "useEvents", use: () => useEvents(inv), path: `/investigations/${inv}/events`, body: events },
    {
      name: "useObservables",
      use: () => useObservables(inv),
      path: `/investigations/${inv}/observables`,
      body: observables,
    },
    { name: "useEvidence", use: () => useEvidence(inv), path: `/investigations/${inv}/evidence`, body: evidence },
    {
      name: "useTTPReports",
      use: () => useTTPReports(inv),
      path: `/investigations/${inv}/ttp-reports`,
      body: boardTtps,
    },
    {
      name: "useTTPReport",
      use: () => useTTPReport(ttpReport.id),
      path: `/ttp-reports/${ttpReport.id}`,
      body: ttpReport,
    },
    { name: "useWorkspaceTTPs", use: () => useWorkspaceTTPs(ws), path: `/workspaces/${ws}/ttp-reports`, body: wsTtps },
    { name: "useAdjacent", use: () => useAdjacent(inv), path: `/investigations/${inv}/adjacent`, body: adjacent },
    {
      name: "useActionRequests",
      use: () => useActionRequests(inv),
      path: `/investigations/${inv}/action-requests`,
      body: actionRequests,
    },
    { name: "useSystems", use: () => useSystems(ws), path: `/workspaces/${ws}/systems`, body: systems },
    { name: "useSystem", use: () => useSystem(hub.id), path: `/systems/${hub.id}`, body: hub },
    {
      name: "useMergeSuggestions",
      use: () => useMergeSuggestions(ws),
      path: `/workspaces/${ws}/systems/merge-suggestions`,
      body: mergeSuggestions,
    },
    { name: "useThreatActors", use: () => useThreatActors(), path: "/threat-actors", body: actors },
    { name: "useTemplates", use: () => useTemplates(), path: "/ttp-templates", body: templates },
    { name: "useCopReleases", use: () => useCopReleases(ws), path: `/workspaces/${ws}/cop/releases`, body: releases },
    { name: "useTechniques", use: () => useTechniques(), path: "/techniques", body: techniques },
    { name: "useActionTypes", use: () => useActionTypes(), path: "/action-types", body: actionTypes },
    {
      name: "useInvestigations",
      use: () => useInvestigations(ws),
      path: `/workspaces/${ws}/investigations`,
      body: investigations,
    },
    { name: "useMap", use: () => useMap(ws), path: `/workspaces/${ws}/map`, body: map },
    {
      name: "useSystemEvents",
      use: () => useSystemEvents(hub.id),
      path: `/systems/${hub.id}/events`,
      body: systemEvents,
    },
    { name: "useSubnets", use: () => useSubnets(ws), path: `/workspaces/${ws}/environment/subnets`, body: subnets },
    {
      name: "useCopDiff",
      use: () => useCopDiff(ws, release),
      path: `/workspaces/${ws}/cop/releases/${release}/diff`,
      body: copDiff,
    },
  ] satisfies Query[])("$name reads GET $path", async ({ use, path, body }) => {
    const api = mockApi({ [`GET ${path}`]: body });

    const { result } = run<UseQueryResult>(use);

    await waitFor(() => expect(result.current.data).toEqual(body));
    expect(api.called(`GET ${path}`)).toHaveLength(1);
  });

  it.each([
    { layers: undefined, asked: "ttp,events" },
    { layers: "ttp", asked: "ttp" },
  ])("asks the map for the layers $asked", async ({ layers, asked }) => {
    const api = mockApi({ "GET /workspaces/:ws/map": map });

    const { result } = run(() => useMap(ws, layers));

    await waitFor(() => expect(result.current.data).toEqual(map));
    expect(nth(api.called(`GET /workspaces/${ws}/map`), 0).query.get("layers")).toBe(asked);
  });

  it.each([
    { name: "useTTPReport", use: () => useTTPReport(null) },
    { name: "useSystem", use: () => useSystem(undefined) },
    { name: "useSystemEvents", use: () => useSystemEvents("") },
    { name: "useCopDiff", use: () => useCopDiff(ws, null) },
  ] satisfies Omit<Query, "path" | "body">[])("$name waits, asking nothing, until there is an id", ({ use }) => {
    const api = mockApi({});

    const { result } = run<UseQueryResult>(use);

    expect(result.current.fetchStatus).toBe("idle");
    expect(result.current.data).toBeUndefined();
    expect(api.calls).toEqual([]);
  });
});

describe("the known-value index", () => {
  const [type, subtype, value] = nth(obsIndex.items, 0) as [string, string, string];

  it("keys each known value in lower case, with its type and subtype", async () => {
    mockApi({ "GET /workspaces/:ws/observables/index": { items: [[type, subtype, value]] } });

    const { result } = run(() => useKnownIndex(ws));

    await waitFor(() => expect(result.current.data).toEqual({ [value.toLowerCase()]: [`${type}.${subtype}`] }));
  });

  it("collects every type a value is known as, with or without a subtype", async () => {
    mockApi({
      "GET /workspaces/:ws/observables/index": {
        items: [
          [type, subtype, value],
          ["host", null, value.toUpperCase()],
        ],
      },
    });

    const { result } = run(() => useKnownIndex(ws));

    await waitFor(() => expect(result.current.data).toEqual({ [value.toLowerCase()]: [`${type}.${subtype}`, "host"] }));
  });

  it("knows every recorded value", async () => {
    mockApi({ "GET /workspaces/:ws/observables/index": obsIndex });

    const { result } = run(() => useKnownIndex(ws));

    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(Object.keys(result.current.data!)).toHaveLength(obsIndex.items.length);
  });
});

describe("invalidating after an edit", () => {
  /** A board, a workspace's systems and one system's hub on screen at once, and the invalidators. */
  function screenWithData() {
    const api = mockApi({
      "GET /investigations/:id": board,
      "GET /workspaces/:ws/systems": systems,
      "GET /systems/:id": hub,
    });
    const view = run(() => ({
      board: useBoard(inv),
      systems: useSystems(ws),
      hub: useSystem(hub.id),
      invalidateBoard: useInvalidateBoard(inv),
      invalidateBoardAndWorkspace: useInvalidateBoard(inv, ws),
      invalidateSystems: useInvalidateSystems(ws),
    }));
    return { api, ...view };
  }
  const loaded = (r: ReturnType<typeof screenWithData>["result"]) =>
    waitFor(() =>
      expect([r.current.board.data, r.current.systems.data, r.current.hub.data]).toEqual([board, systems, hub]),
    );

  it("refetches the board, and not the workspace, after a board edit", async () => {
    const { api, result } = screenWithData();
    await loaded(result);

    act(() => result.current.invalidateBoard());

    await waitFor(() => expect(api.called(`GET /investigations/${inv}`)).toHaveLength(2));
    expect(api.called(`GET /workspaces/${ws}/systems`)).toHaveLength(1);
  });

  it("refetches the board and the workspace's systems after a board edit that touches them", async () => {
    const { api, result } = screenWithData();
    await loaded(result);

    act(() => result.current.invalidateBoardAndWorkspace());

    await waitFor(() => expect(api.called(`GET /investigations/${inv}`)).toHaveLength(2));
    await waitFor(() => expect(api.called(`GET /workspaces/${ws}/systems`)).toHaveLength(2));
    expect(api.called(`GET /systems/${hub.id}`)).toHaveLength(2);
  });

  it("refetches everything showing systems, and not the board, after a system edit", async () => {
    const { api, result } = screenWithData();
    await loaded(result);

    await act(() => result.current.invalidateSystems());

    await waitFor(() => expect(api.called(`GET /workspaces/${ws}/systems`)).toHaveLength(2));
    await waitFor(() => expect(api.called(`GET /systems/${hub.id}`)).toHaveLength(2));
    expect(api.called(`GET /investigations/${inv}`)).toHaveLength(1);
  });
});

describe("links", () => {
  it("opens a TTP report's drawer on its board, with the id escaped", () => {
    expect(ttpHref(ws, inv, "ttp 1&2")).toBe(`/w/${ws}/i/${inv}?ttp=ttp%201%262`);
  });

  it("links a board by its full path, for plain anchors on a replay card", () => {
    expect(boardHref(ws, inv)).toBe(`/app/w/${ws}/i/${inv}`);
  });

  it("links evidence to its inline download", () => {
    const id = nth(evidence, 0).id;

    expect(evidenceHref(id)).toBe(`/v1/evidence/${id}/download?inline=true`);
  });
});

describe("timestamps in pasted text", () => {
  // The golden vectors' `frontend` column: hasTimestamp is a hint, so where it differs from the backend's
  // finder the vectors say so (see their comment).
  it.each(timestampVectors.cases)("finds $kind: $frontend", ({ text, frontend }) => {
    expect(hasTimestamp(text)).toBe(frontend);
  });
});
