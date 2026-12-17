// Thin fetch wrapper: cookie session, CSRF header on writes, JSON in and out, typed errors.

/** The HTTP status codes the frontend tells apart. */
export const HTTP_STATUS = {
  noContent: 204,
  badRequest: 400,
  unauthorized: 401,
  forbidden: 403,
  notFound: 404,
  conflict: 409,
  serverError: 500,
} as const;

const API_PREFIX = "/v1";
/** The refusal of every change while the incident is archived (SPEC 2.20); the backend's `ARCHIVED_MESSAGE`
 * (`core/principal.py`), which a backend test holds this to. */
export const ARCHIVED_DETAIL = "The incident is archived, so it is read-only";
/** The window event that refusal sends, so the shell reloads the user and shows the incident archived. */
export const ARCHIVED_EVENT = "bluemeld:archived";
const SIGN_IN_PATH = "/auth/login";
/** How long a download's object URL and link outlive the click that starts the download. */
const DOWNLOAD_CLEANUP_MS = 1000;

let csrfToken: string | null = null;

/** The page is on its way to the sign-in page because the person signed out. */
let signingOut = false;

/** Say that this page is signing out, so a request refused meanwhile doesn't send the browser back here after the next
 * sign-in. A page the browser brings back (its Back button) is no longer signing out. */
export function beginSignOut(): void {
  signingOut = true;
  window.addEventListener("pageshow", () => (signingOut = false), { once: true });
}

/** Set the CSRF token sent with every write (from the session; null after signing out). */
export function setCsrf(token: string | null): void {
  csrfToken = token;
}

/** A JSON object (not an array or null). */
function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The field `key` of a JSON object, when it is a non-empty string. */
function textField(value: unknown, key: string): string | undefined {
  const field = isRecord(value) ? value[key] : undefined;
  return typeof field === "string" && field ? field : undefined;
}

/**
 * An HTTP error from the API. `detail` is the body's `detail` as FastAPI sends it: a sentence, a list of
 * validation errors, or an object with fields; narrow it before use (see `errorDetail`).
 */
export class ApiError extends Error {
  status: number;
  detail: unknown;
  constructor(status: number, detail: unknown) {
    super(messageOf(status, detail));
    this.status = status;
    this.detail = detail;
  }
}

function messageOf(status: number, detail: unknown): string {
  if (typeof detail === "string") return detail;
  return textField(detail, "message") ?? `HTTP ${status}`;
}

/** A request body: JSON-encoded unless it is form data. */
type Json = object | null | undefined;

function encodeBody(body: Json | FormData): { payload?: BodyInit; contentType?: string } {
  if (body instanceof FormData) return { payload: body };
  if (body === undefined) return {};
  return { payload: JSON.stringify(body), contentType: "application/json" };
}

function requestHeaders(method: string, contentType: string | undefined): Record<string, string> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (contentType) headers["Content-Type"] = contentType;
  if (method !== "GET" && csrfToken) headers["X-CSRF-Token"] = csrfToken;
  return headers;
}

/** A 401 outside signing in: send the browser to the sign-in page (and back here after), unless it is there already or
 * on its way there. */
function notSignedIn(): ApiError {
  const { pathname, search } = window.location;
  const back = encodeURIComponent(pathname + search);
  if (!signingOut && !pathname.startsWith("/login") && pathname !== "/") window.location.href = `/?next=${back}`;
  return new ApiError(HTTP_STATUS.unauthorized, "Not signed in");
}

/** The `detail` of an error response: the JSON body's `detail`, the whole body, or the status text. */
async function readDetail(res: Response): Promise<unknown> {
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    return res.statusText; // not JSON
  }
  if (body === null) return res.statusText; // JSON null carries no detail
  return (isRecord(body) ? body.detail : undefined) ?? body;
}

/** The error for a refused request; a refusal because the incident is archived also tells the shell. */
function refused(status: number, detail: unknown): ApiError {
  if (status === HTTP_STATUS.conflict && detail === ARCHIVED_DETAIL) window.dispatchEvent(new Event(ARCHIVED_EVENT));
  return new ApiError(status, detail);
}

/** Send a request and return the response; throws ApiError for any status that isn't ok. */
async function send(method: string, path: string, body?: Json | FormData, signal?: AbortSignal): Promise<Response> {
  const { payload, contentType } = encodeBody(body);
  const res = await fetch(path.startsWith(API_PREFIX) ? path : `${API_PREFIX}${path}`, {
    method,
    headers: requestHeaders(method, contentType),
    body: payload,
    credentials: "same-origin",
    signal,
  });
  if (res.status === HTTP_STATUS.unauthorized && !path.includes(SIGN_IN_PATH)) throw notSignedIn();
  if (!res.ok) throw refused(res.status, await readDetail(res));
  return res;
}

async function request<T>(method: string, path: string, body?: Json | FormData, signal?: AbortSignal): Promise<T> {
  const res = await send(method, path, body, signal);
  if (res.status === HTTP_STATUS.noContent) return undefined as T;
  const contentType = res.headers.get("content-type") || "";
  // The one untyped boundary: the response is the type the caller names (shared/types.ts mirrors the API).
  return (contentType.includes("json") ? res.json() : res.text()) as Promise<T>;
}

/** The API under `/v1`, typed by the caller: `api.get<Board>(…)`. Writes send the CSRF token. */
export const api = {
  get: <T = unknown>(path: string, signal?: AbortSignal): Promise<T> => request<T>("GET", path, undefined, signal),
  post: <T = unknown>(path: string, body?: Json | FormData): Promise<T> => request<T>("POST", path, body ?? {}),
  put: <T = unknown>(path: string, body?: Json): Promise<T> => request<T>("PUT", path, body ?? {}),
  patch: <T = unknown>(path: string, body?: Json): Promise<T> => request<T>("PATCH", path, body ?? {}),
  del: <T = unknown>(path: string): Promise<T> => request<T>("DELETE", path),
  upload: <T = unknown>(path: string, fields: Record<string, string | Blob>): Promise<T> => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.append(k, v);
    return request<T>("POST", path, fd);
  },
};

/** A query string from the parameters that have a value ("?a=1&b=x"), or "" when none has. */
export function qs(params: Record<string, string | number | boolean | null | undefined>): string {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") u.set(k, String(v));
  const s = u.toString();
  return s ? `?${s}` : "";
}

/** The sentence to show the user for a failed request, or for any other error. */
export function errorText(e: unknown): string {
  if (!(e instanceof ApiError)) return e instanceof Error ? e.message : String(e);
  const d = e.detail;
  if (typeof d === "string") return d;
  const message = textField(d, "message");
  if (message) return message;
  if (Array.isArray(d)) return d.map(issueText).join("; ");
  return `Request failed (${e.status})`;
}

/** Whether a request failed with 404: the thing doesn't exist, or the user may not see it. A page shows
 * "not found" only for this; any other failure is a load error with Try again. */
export function isNotFound(e: unknown): boolean {
  return e instanceof ApiError && e.status === HTTP_STATUS.notFound;
}

/** One FastAPI validation error: its `msg`, or the whole entry when it has none. */
function issueText(issue: unknown): string {
  return textField(issue, "msg") ?? JSON.stringify(issue);
}

/**
 * The object FastAPI sent as `detail` with an ApiError (of this `status`, when one is given), such as a 409's
 * `{ actor_id }`; null for any other error, or when the detail is a sentence or a list.
 */
export function errorDetail(e: unknown, status?: number): Readonly<Record<string, unknown>> | null {
  if (!(e instanceof ApiError) || (status !== undefined && e.status !== status)) return null;
  return isRecord(e.detail) ? e.detail : null;
}

// A Content-Disposition's exact name (RFC 5987, UTF-8 percent-encoded) and its quoted ASCII fallback.
const FILENAME_EXACT = /filename\*=UTF-8''([^;]+)/i;
const FILENAME_QUOTED = /filename="([^"]+)"/;

/** `encoded` percent-decoded, or null when it is malformed. */
function percentDecoded(encoded: string): string | null {
  try {
    return decodeURIComponent(encoded);
  } catch {
    return null; // the caller falls back to the quoted name
  }
}

/** The name a Content-Disposition gives a file: the exact one (`filename*`) when it decodes, else the
 * quoted ASCII one, else "download". */
function downloadName(disposition: string): string {
  const exact = FILENAME_EXACT.exec(disposition)?.[1];
  return (exact && percentDecoded(exact)) || (FILENAME_QUOTED.exec(disposition)?.[1] ?? "download");
}

/** Download a file from the API, named as the response's Content-Disposition says. */
export async function download(path: string): Promise<void> {
  const res = await send("GET", path);
  const blob = await res.blob();
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = downloadName(res.headers.get("content-disposition") || "");
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, DOWNLOAD_CLEANUP_MS);
}
