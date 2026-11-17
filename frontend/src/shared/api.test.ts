import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockApi, reply } from "../test/render";
import board from "../test/fixtures/api/investigation.json";
import { api, ApiError, download, errorDetail, errorText, isNotFound, qs, setCsrf } from "./api";

/** Answer every request with this response (for bodies and statuses the JSON route table can't send). */
function respond(make: () => Response) {
  const fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(make()));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

/** The headers of the one request made. */
function headersOf(fetchMock: ReturnType<typeof respond>): Record<string, string> {
  return fetchMock.mock.calls[0]![1]!.headers as Record<string, string>;
}

/** Put the page at `path` (the browser boundary: navigation is recorded, not performed). */
function openAt(pathname: string, search = "") {
  const location = { pathname, search, href: `http://localhost${pathname}${search}` };
  vi.stubGlobal("location", location);
  return location;
}

/** The error a request fails with. */
async function failure(p: Promise<unknown>): Promise<ApiError> {
  const e: unknown = await p.then(
    () => null,
    (err: unknown) => err,
  );
  if (!(e instanceof ApiError)) throw new Error(`Expected an ApiError, got ${String(e)}`);
  return e;
}

const investigationId = board.investigation.id;

beforeEach(() => {
  setCsrf("csrf-123");
});

afterEach(() => {
  setCsrf(null);
  vi.useRealTimers();
});

describe("requests", () => {
  it("reads JSON from under /v1 with the session cookie", async () => {
    const http = mockApi({ "GET /investigations/:id": board });

    const out = await api.get(`/investigations/${investigationId}`);

    expect(out).toEqual(board);
    expect(http.called(`GET /investigations/${investigationId}`)).toHaveLength(1);
  });

  it("sends no CSRF token with a read", async () => {
    const fetchMock = respond(() => Response.json({}));

    await api.get("/me");

    expect(headersOf(fetchMock)).toEqual({ Accept: "application/json" });
    expect(fetchMock.mock.calls[0]![1]).toMatchObject({ method: "GET", credentials: "same-origin" });
  });

  it("does not prefix a path that already starts with /v1", async () => {
    const fetchMock = respond(() => Response.json({}));

    await api.get("/v1/me");

    expect(fetchMock.mock.calls[0]![0]).toBe("/v1/me");
  });

  it.each([
    ["post", "POST"],
    ["put", "PUT"],
    ["patch", "PATCH"],
  ] as const)("sends %s bodies as JSON with the CSRF token", async (verb, method) => {
    const fetchMock = respond(() => Response.json({ ok: true }));

    await api[verb]("/systems/sys_1", { label: "WKS-FIN-07" });

    const init = fetchMock.mock.calls[0]![1]!;
    expect(init.method).toBe(method);
    expect(init.body).toBe(JSON.stringify({ label: "WKS-FIN-07" }));
    expect(headersOf(fetchMock)).toEqual({
      Accept: "application/json",
      "Content-Type": "application/json",
      "X-CSRF-Token": "csrf-123",
    });
  });

  it("sends an empty object when a write has no body", async () => {
    const http = mockApi({ "POST /auth/logout": {} });

    await api.post("/auth/logout");

    expect(http.called("POST /auth/logout")[0]!.body).toEqual({});
  });

  it("sends a delete without a body, with the CSRF token", async () => {
    const fetchMock = respond(() => new Response(null, { status: 204 }));

    const out = await api.del("/cards/crd_1");

    expect(out).toBeUndefined();
    expect(fetchMock.mock.calls[0]![1]!.body).toBeUndefined();
    expect(headersOf(fetchMock)["X-CSRF-Token"]).toBe("csrf-123");
  });

  it("sends no CSRF token after signing out", async () => {
    const fetchMock = respond(() => Response.json({}));
    setCsrf(null);

    await api.post("/auth/login", { email: "lee@demo.test" });

    expect(headersOf(fetchMock)["X-CSRF-Token"]).toBeUndefined();
  });

  it("uploads files as form data, letting the browser set the content type", async () => {
    const fetchMock = respond(() => Response.json({ id: "upl_1" }));
    const file = new File(["hostname,ip\n"], "cmdb.csv", { type: "text/csv" });

    await api.upload("/workspaces/ws_1/environment/uploads", { file, kind: "asset_list" });

    const body = fetchMock.mock.calls[0]![1]!.body as FormData;
    expect(body.get("kind")).toBe("asset_list");
    expect((body.get("file") as File).name).toBe("cmdb.csv");
    expect(headersOf(fetchMock)).toEqual({ Accept: "application/json", "X-CSRF-Token": "csrf-123" });
  });

  it("returns a text response as text", async () => {
    respond(() => new Response("hostname,ip\n", { headers: { "content-type": "text/csv" } }));

    expect(await api.get("/export.csv")).toBe("hostname,ip\n");
  });

  it("returns a response without a content type as text", async () => {
    respond(() => new Response("plain"));

    expect(await api.get("/ping")).toBe("plain");
  });
});

describe("errors", () => {
  it("fails with the API's sentence and status", async () => {
    mockApi({ "POST /cards": reply(409, { detail: "The board is closed" }) });

    const e = await failure(api.post("/cards", {}));

    expect(e.status).toBe(409);
    expect(e.message).toBe("The board is closed");
    expect(e.detail).toBe("The board is closed");
  });

  it("fails with the message of a structured detail and keeps its fields", async () => {
    const detail = { message: "Already linked to an actor", actor_id: "ta_1" };
    mockApi({ "POST /cards": reply(409, { detail }) });

    const e = await failure(api.post("/cards", {}));

    expect(e.message).toBe("Already linked to an actor");
    expect(e.detail).toEqual(detail);
  });

  it("names the status when the detail has no message", async () => {
    mockApi({ "POST /cards": reply(409, { detail: { actor_id: "ta_1" } }) });

    expect((await failure(api.post("/cards", {}))).message).toBe("HTTP 409");
  });

  it("keeps a body without a detail as the detail", async () => {
    mockApi({ "GET /me": reply(500, { error: "boom" }) });

    expect((await failure(api.get("/me"))).detail).toEqual({ error: "boom" });
  });

  it("uses the status text when the body isn't JSON", async () => {
    respond(() => new Response("<html>Bad gateway</html>", { status: 502, statusText: "Bad Gateway" }));

    const e = await failure(api.get("/me"));

    expect(e.status).toBe(502);
    expect(e.detail).toBe("Bad Gateway");
    expect(e.message).toBe("Bad Gateway");
  });

  it("uses the status text when the body is JSON null", async () => {
    respond(() => new Response("null", { status: 503, statusText: "Service Unavailable" }));

    expect((await failure(api.get("/me"))).detail).toBe("Service Unavailable");
  });

  it("sends the browser to sign in, and back here after, when the session has ended", async () => {
    const location = openAt("/app/w/ws_1", "?system=sys_1");
    mockApi({ "GET /me": reply(401, { detail: "Session expired" }) });

    const e = await failure(api.get("/me"));

    expect(e.status).toBe(401);
    expect(e.message).toBe("Not signed in");
    expect(location.href).toBe(`/?next=${encodeURIComponent("/app/w/ws_1?system=sys_1")}`);
  });

  it.each(["/", "/login"])("stays on %s when the session has ended there", async (pathname) => {
    const location = openAt(pathname);
    mockApi({ "GET /me": reply(401, {}) });

    expect((await failure(api.get("/me"))).status).toBe(401);
    expect(location.href).toBe(`http://localhost${pathname}`);
  });

  it("reports a refused sign-in as an error instead of sending the browser away", async () => {
    const location = openAt("/");
    mockApi({ "POST /auth/login": reply(401, { detail: "Wrong email or password" }) });

    const e = await failure(api.post("/auth/login", { email: "lee@demo.test", password: "x" }));

    expect(e.message).toBe("Wrong email or password");
    expect(location.href).toBe("http://localhost/");
  });
});

describe("qs", () => {
  it.each([
    [{}, ""],
    [{ a: 1 }, "?a=1"],
    [{ q: "fin ws", all: true }, "?q=fin+ws&all=true"],
    [{ a: undefined, b: null, c: "" }, ""],
    [{ a: 0, b: false }, "?a=0&b=false"],
    [{ tag: "a&b=c" }, "?tag=a%26b%3Dc"],
  ])("builds %j as %j", (params, query) => {
    expect(qs(params)).toBe(query);
  });
});

describe("errorText", () => {
  it.each([
    ["an API sentence", new ApiError(409, "The board is closed"), "The board is closed"],
    ["an API message", new ApiError(409, { message: "Already linked", actor_id: "ta_1" }), "Already linked"],
    [
      "validation errors",
      new ApiError(422, [{ msg: "Field required" }, { msg: "Too long" }]),
      "Field required; Too long",
    ],
    ["a validation error without a message", new ApiError(422, [{ loc: ["body"] }]), '{"loc":["body"]}'],
    ["an empty message", new ApiError(409, { message: "" }), "Request failed (409)"],
    ["a detail without a message", new ApiError(500, { trace: "x" }), "Request failed (500)"],
    ["any other error", new Error("Network down"), "Network down"],
    ["a thrown string", "offline", "offline"],
  ])("explains %s", (_case, e, text) => {
    expect(errorText(e)).toBe(text);
  });
});

describe("errorDetail", () => {
  const conflict = new ApiError(409, { actor_id: "ta_1" });

  it("gives the fields of a structured detail", () => {
    expect(errorDetail(conflict)).toEqual({ actor_id: "ta_1" });
  });

  it("gives the fields when the status matches", () => {
    expect(errorDetail(conflict, 409)).toEqual({ actor_id: "ta_1" });
  });

  it.each([
    ["another status", conflict, 404],
    ["a sentence", new ApiError(409, "The board is closed"), 409],
    ["a list", new ApiError(422, [{ msg: "Field required" }]), 422],
    ["an error that isn't the API's", new Error("x"), undefined],
  ])("gives nothing for %s", (_case, e, status) => {
    expect(errorDetail(e, status)).toBeNull();
  });
});

describe("isNotFound", () => {
  it.each([
    ["a 404", new ApiError(404, "Bulletin not found"), true],
    ["a 403", new ApiError(403, "Not yours"), false],
    ["a 500", new ApiError(500, "Server error"), false],
    ["a network error", new TypeError("Failed to fetch"), false],
    ["no error", null, false],
  ])("tells %s", (_case, e, expected) => {
    expect(isNotFound(e)).toBe(expected);
  });
});

describe("download", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.runOnlyPendingTimers();
  });

  /** The link the download clicked (the browser boundary: the click is recorded, not followed). */
  function captureClicks(): HTMLAnchorElement[] {
    const clicked: HTMLAnchorElement[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(this);
    });
    return clicked;
  }

  it("saves the file under the name the server gives", async () => {
    const clicked = captureClicks();
    respond(
      () => new Response("a,b\n", { headers: { "content-disposition": 'attachment; filename="BLUE1-T3 report.csv"' } }),
    );

    await download("/ttp-reports/ttp_1/export.csv");

    expect(clicked).toHaveLength(1);
    expect(clicked[0]!.download).toBe("BLUE1-T3 report.csv");
    expect(clicked[0]!.href).toBe("blob:test");
  });

  it("saves the file under its exact name from filename*, not the ASCII fallback (regression: non-Latin titles)", async () => {
    const clicked = captureClicks();
    const disposition = `attachment; filename="____-v1-TLP-AMBER.pdf"; filename*=UTF-8''${encodeURIComponent("Маяк-v1-TLP-AMBER.pdf")}`;
    respond(() => new Response("%PDF", { headers: { "content-disposition": disposition } }));

    await download("/versions/ver_1/export?format=pdf");

    expect(clicked[0]!.download).toBe("Маяк-v1-TLP-AMBER.pdf");
  });

  it("falls back to the quoted name when filename* can't be decoded", async () => {
    const clicked = captureClicks();
    respond(
      () =>
        new Response("x", {
          headers: { "content-disposition": "attachment; filename=\"report.pdf\"; filename*=UTF-8''%E0%A4%A" },
        }),
    );

    await download("/versions/ver_1/export?format=pdf");

    expect(clicked[0]!.download).toBe("report.pdf");
  });

  it("names the file 'download' when the server gives no name", async () => {
    const clicked = captureClicks();
    respond(() => new Response("x"));

    await download("/evidence/ev_1/download");

    expect(clicked[0]!.download).toBe("download");
  });

  it("keeps the link and the file for a second after the click", async () => {
    const clicked = captureClicks();
    const revoke = vi.spyOn(URL, "revokeObjectURL");
    respond(() => new Response("x"));

    await download("/evidence/ev_1/download");
    vi.advanceTimersByTime(999);

    expect(clicked[0]!.isConnected).toBe(true);
    expect(revoke).not.toHaveBeenCalled();
  });

  it("removes the link and frees the file a second after the click", async () => {
    const clicked = captureClicks();
    const revoke = vi.spyOn(URL, "revokeObjectURL");
    respond(() => new Response("x"));

    await download("/evidence/ev_1/download");
    vi.advanceTimersByTime(1000);

    expect(clicked[0]!.isConnected).toBe(false);
    expect(revoke).toHaveBeenCalledWith("blob:test");
  });

  it("fails without saving anything when the file can't be fetched", async () => {
    const clicked = captureClicks();
    mockApi({});

    const e = await failure(download("/evidence/ev_missing/download"));

    expect(e.status).toBe(404);
    expect(clicked).toHaveLength(0);
  });
});
