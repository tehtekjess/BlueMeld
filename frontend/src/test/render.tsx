// Helpers for component tests: a fake signed-in user, a mocked /v1 API, and a render function that
// mounts a page the way a bundle does (user context, data cache, toasts, router).
//
//   const api = mockApi({ "GET /versions/:id": version, "POST /versions/:id/accept": {} });
//   renderPage(<VersionDetailPage />, { me: makeMe({ org_roles: ["intel_lead"] }), path: "/versions/:vid", url: "/versions/ver_1" });
//   expect(await screen.findByText("v1")).toBeInTheDocument();
//   expect(api.unmatched).toEqual([]);
import type { ReactElement } from "react";
import { act, render } from "@testing-library/react";
import { QueryClient } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { vi } from "vitest";
import { MeProvider } from "@shared/MeProvider";
import { setCsrf } from "@shared/api";
import { ErrorBoundary } from "@shared/ui/ErrorBoundary";
import type { Labels, Me } from "@shared/types";
import { FakeEventSource } from "./setup";

export const DEFAULT_LABELS: Labels = {
  workspace: "Workspace",
  workspaces: "Workspaces",
  investigator: "Investigator",
  intel_cell: "Intel cell",
  management: "Management",
  gold: "Gold team",
  bulletin: "Bulletin",
  bulletins: "Bulletins",
  investigation: "Investigation",
  investigations: "Investigations",
  external_stage: "External stage",
};

type MeOverrides = Partial<Omit<Me, "user" | "org">> & { user?: Partial<Me["user"]>; org?: Partial<Me["org"]> };

/** A signed-in user. Defaults to an investigator in workspace `ws_1`. */
export function makeMe(o: MeOverrides = {}): Me {
  const { user, org, ...rest } = o;
  return {
    user: {
      id: "usr_me",
      name: "Test User",
      email: "me@test",
      tlp_clearance: "AMBER",
      kind: "user",
      show_advanced_tools: true, // the board as an experienced hunter sees it; tests of the simpler view say false
      ...user,
    },
    org: {
      id: "org_1",
      name: "Test Org",
      slug: "test",
      labels: { ...DEFAULT_LABELS },
      coach_mode: "operational",
      model_policy: "off",
      coach_paused: false,
      management_view: "reviewed", // Management sees only the boards its reports rely on
      intel_lead_approves_urgent: true,
      allow_self_approval: false,
      internal_domains: [],
      archived_at: null, // the incident is live
      ...org,
    },
    roles: [],
    org_roles: [],
    workspaces: [{ id: "ws_1", name: "Blue team 1", slug: "blue-1", code: "BLUE1", roles: ["investigator"] }],
    executor_groups: [],
    csrf_token: "csrf",
    apps: ["investigator"],
    observable_types: [],
    pictures: {}, // nobody has a profile picture
    ...rest,
  };
}

/** A request the page made: its method, path (without /v1), query and parsed JSON body. */
export interface ApiCall {
  method: string;
  path: string;
  query: URLSearchParams;
  /** The parsed JSON body; a test casts it to the shape it expects. */
  body: unknown;
}

export class Reply {
  constructor(
    public status: number,
    public body: unknown,
  ) {}
}

/** The item at `index` (negative counts from the end, as `Array.at` does). Throws when there is none,
 * so a short fixture or a missing element fails the test with a clear message. */
export function nth<T>(items: readonly T[], index: number): T {
  const item = items.at(index);
  if (item === undefined) throw new Error(`No item at index ${index}: the list has ${items.length}`);
  return item;
}

/** Respond with an error status, e.g. `reply(409, { detail: "The board is closed" })`. */
export function reply(status: number, body: unknown = {}) {
  return new Reply(status, body);
}

/** A route that fails its first call with `error` (a 500 by default) and answers every later call with
 * `then` (JSON, a `reply()` or a route handler), to test Try again: `{ "GET /cop/releases": failOnce(releases) }`. */
export function failOnce(then: unknown, error: Reply = reply(500, { detail: "Server error" })): RouteHandler {
  let failed = false;
  return (call, params) => {
    if (!failed) {
      failed = true;
      return error;
    }
    return isRouteHandler(then) ? then(call, params) : then;
  };
}

/** The newest toast. Toasts outlive the test that showed them (they expire on a timer), so check the
 * newest one rather than any with the text: `await waitFor(() => expect(latestToast()).toHaveTextContent(…))`. */
export function latestToast(): HTMLElement | null {
  return document.querySelector<HTMLElement>(".toasts .toast:last-child");
}

/** A route that computes its answer from the call and the path's `:name` parameters. */
type RouteHandler = (call: ApiCall, params: Record<string, string>) => unknown;

interface Route {
  method: string | undefined;
  rx: RegExp;
  names: string[];
  /** The answer as JSON, a `reply()`, or a RouteHandler that returns either. */
  handler: unknown;
}

function toRoute(key: string, handler: unknown): Route {
  const [method, pattern] = key.split(" ");
  if (pattern === undefined) throw new Error(`mockApi route "${key}" is not "METHOD /path"`);
  const names: string[] = [];
  const rx = new RegExp("^" + pattern.replace(/:[A-Za-z_]+/g, (m) => (names.push(m.slice(1)), "([^/]+)")) + "$");
  return { method, rx, names, handler };
}

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  return input instanceof URL ? input.href : input.url;
}

/** A request body as the API would read it: parsed JSON, or the raw body when it isn't JSON. */
function parseBody(body: RequestInit["body"]): unknown {
  if (typeof body !== "string") return body;
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return body; // not JSON: tests see the text
  }
}

async function answer(route: Route, call: ApiCall, match: RegExpExecArray): Promise<Response> {
  const params = Object.fromEntries(route.names.map((n, i) => [n, decodeURIComponent(match[i + 1] ?? "")]));
  const out: unknown = isRouteHandler(route.handler) ? await route.handler(call, params) : route.handler;
  if (out instanceof Reply) return json(out.status, out.body);
  return json(200, out ?? {});
}

function isRouteHandler(handler: unknown): handler is RouteHandler {
  return typeof handler === "function";
}

/**
 * Replace fetch with a route table keyed by "METHOD /path" (without /v1; `:name` matches one
 * segment). A value is returned as JSON; a function gets the call and path params; `reply()` sets
 * an error status. Unmatched calls return 404 and are recorded in `unmatched`.
 */
export function mockApi(routes: Record<string, unknown>) {
  const table = Object.entries(routes).map(([key, handler]) => toRoute(key, handler));
  const calls: ApiCall[] = [];
  const unmatched: string[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(urlOf(input), "http://localhost");
    const path = url.pathname.replace(/^\/v1/, "");
    const method = (init.method || "GET").toUpperCase();
    const call: ApiCall = { method, path, query: url.searchParams, body: parseBody(init.body) };
    calls.push(call);
    for (const route of table) {
      const match = route.method === method ? route.rx.exec(path) : null;
      if (match) return answer(route, call, match);
    }
    unmatched.push(`${method} ${path}`);
    return json(404, { detail: `Not mocked: ${method} ${path}` });
  });
  vi.stubGlobal("fetch", fetchMock);
  return {
    calls,
    unmatched,
    /** The calls made to one route, e.g. `api.called("POST /ttp-reports/t1/submit")`. */
    called(key: string) {
      const [method, path] = key.split(" ");
      return calls.filter((c) => c.method === method && c.path === path);
    },
  };
}

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/**
 * Render a page inside the providers a bundle uses. `path` is the route pattern and `url` the
 * location to open (both without the bundle prefix). `refresh` stands in for reloading the signed-in
 * user (`useRefreshMe`); without it a refresh does nothing.
 */
export function renderPage(
  ui: ReactElement,
  opts: { me?: Me; path?: string; url?: string; refresh?: () => Promise<void> } = {},
) {
  const me = opts.me ?? makeMe();
  setCsrf(me.csrf_token);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } },
  });
  const path = opts.path ?? "/";
  const result = render(
    <MeProvider me={me} refresh={opts.refresh} client={client}>
      <MemoryRouter initialEntries={[opts.url ?? path]}>
        <ErrorBoundary>
          <Routes>
            <Route path={path} element={ui} />
            <Route path="*" element={<div data-testid="navigated-away" />} />
          </Routes>
        </ErrorBoundary>
      </MemoryRouter>
    </MeProvider>,
  );
  return { ...result, client };
}

/**
 * Send the page a live message on `topic` through the stream it has open for that topic. Throws when no open
 * stream carries the topic, so wrap it in `waitFor` while the page connects: `await waitFor(() => emitLive(topic))`.
 * `data` is what else the message carries.
 */
export function emitLive(topic: string, type = "changed", data: Record<string, unknown> = {}): void {
  const stream = FakeEventSource.instances.find(
    (s) =>
      s.readyState !== 2 && new URL(s.url, "http://localhost").searchParams.get("topics")?.split(",").includes(topic),
  );
  if (!stream) throw new Error(`No open live stream carries the topic ${topic}`);
  act(() => stream.emit("message", { ...data, topic, type }));
}
