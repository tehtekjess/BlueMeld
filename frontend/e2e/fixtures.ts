// Shared end-to-end fixtures: sign in as a demo user, and watch every page for the signs of a
// defect (an uncaught exception, a crashed page, a failed load, a server error, a stuck spinner).
// The callback passed to waitForFunction runs in the browser, so it needs the DOM types.
/// <reference lib="dom" />
import { randomBytes } from "node:crypto";
import { test as base, expect, type Page, type BrowserContext } from "@playwright/test";
import { slowdownOf } from "./engines";

export const PASSWORD = "bluemeld";

/** The demo users and the area each lands in. */
export const USERS = {
  lee: "/app/",
  alice: "/app/",
  bob: "/app/",
  ivy: "/intel/",
  ian: "/intel/",
  mara: "/management/",
  casey: "/management/",
  gus: "/gold/",
  nora: "/gold/",
  admin: "/admin/",
} as const;
export type Who = keyof typeof USERS;

export interface Problem {
  url: string;
  kind:
    "page error" | "console error" | "server error" | "client error" | "crashed page" | "load error" | "stuck spinner";
  detail: string;
}

/** API responses with these statuses are part of normal behaviour on the given paths. */
const EXPECTED_4XX: { status: number; path: RegExp }[] = [
  { status: 401, path: /^\/v1\/me$/ }, // before sign-in
];

/** WebKit's report of an API request it cancelled because the page moved on (the live-update stream,
 * or a fetch still in flight during a crawl): it reads like a refused cross-origin load ("Fetch API
 * cannot load http://host/v1/intel/queue due to access control checks."), though the request is
 * same-origin, so no access control applies. Only the page's own host counts: a load from another
 * origin is a real refusal, and a request the server refuses still shows as a client error. `text` is
 * the error's message and stack: Playwright can split WebKit's text at the URL's colon, leaving a
 * message of "/host/v1/… due to access control checks." (seen in the Intel journey), and the stack
 * still has it whole. */
function isCancelledSameOriginRequest(text: string, pageUrl: string): boolean {
  if (!text.includes("due to access control checks")) return false;
  const host = URL.canParse(pageUrl) ? new URL(pageUrl).host : "";
  return host !== "" && text.includes(`//${host}/v1/`);
}

export class Watcher {
  problems: Problem[] = [];
  constructor(private page: Page) {
    page.on("pageerror", (e) => {
      const text = `${e.message}\n${e.stack ?? ""}`;
      if (isCancelledSameOriginRequest(text, page.url())) return;
      this.add("page error", text.slice(0, 800));
    });
    page.on("console", (m) => {
      if (m.type() !== "error") return;
      const text = m.text();
      if (text.startsWith("Failed to load resource")) return; // reported from the response instead
      this.add("console error", text.slice(0, 800));
    });
    page.on("response", (r) => {
      const url = new URL(r.url());
      if (!url.pathname.startsWith("/v1/")) return;
      const s = r.status();
      if (s >= 500) this.add("server error", `${r.request().method()} ${url.pathname} -> ${s}`);
      else if (s >= 400 && !EXPECTED_4XX.some((x) => x.status === s && x.path.test(url.pathname)))
        this.add("client error", `${r.request().method()} ${url.pathname}${url.search} -> ${s}`);
    });
  }
  add(kind: Problem["kind"], detail: string) {
    this.problems.push({ url: this.page.url(), kind, detail });
  }
  /** Fail with every problem seen so far. */
  expectNone() {
    expect(this.problems, this.problems.map((p) => `${p.kind} at ${p.url}: ${p.detail}`).join("\n")).toEqual([]);
  }
}

/** Sign in through the API; the session cookie lands in the page's browser context. */
export async function signIn(context: BrowserContext, who: Who) {
  const r = await context.request.post("/v1/auth/login", { data: { email: `${who}@demo.test`, password: PASSWORD } });
  expect(r.ok(), `sign in as ${who}: ${r.status()} ${await r.text()}`).toBeTruthy();
}

/** How much slower than Chromium the running test's engine is (e2e/engines.ts). */
export function slowdown(): number {
  return slowdownOf(base.info().project.use.browserName);
}

/** Give the running test `ms` milliseconds (as Chromium needs them), scaled for its engine. */
export function allow(ms: number): void {
  base.setTimeout(ms * slowdown());
}

/** A spinner showing this long (scaled for the engine) is stuck. */
const SPINNER_MS = 10_000;

/** Wait until the page has rendered its data: no spinner left, then check it is healthy. */
export async function settle(page: Page, watcher: Watcher) {
  await page.waitForLoadState("domcontentloaded");
  const spinnerMs = SPINNER_MS * slowdown();
  const done = await page
    .waitForFunction(() => !document.querySelector(".loading-page, main .spinner"), null, { timeout: spinnerMs })
    .then(() => true)
    .catch(() => false);
  if (!done) watcher.add("stuck spinner", `a spinner was still showing after ${spinnerMs / 1000} s`);
  await page.waitForTimeout(250);
  if (await page.getByTestId("error-boundary").count())
    watcher.add("crashed page", (await page.getByTestId("error-boundary").first().innerText()).slice(0, 400));
  if (await page.getByTestId("load-error").count())
    watcher.add("load error", (await page.getByTestId("load-error").first().innerText()).slice(0, 400));
}

/** The random bytes in a team's code, two characters each. */
const CODE_BYTES = 3;

/** A code for a team a test adds. The server's own would do, except that two tests adding a team at the same moment are
 * given the same one, and one of them is refused. */
export function teamCode(): string {
  return `T${randomBytes(CODE_BYTES).toString("hex").toUpperCase()}`;
}

export const test = base.extend<{ watcher: Watcher }>({
  // Playwright passes the fixture's value on through the second argument (its docs call it `use`).
  watcher: async ({ page }, provide) => {
    const w = new Watcher(page);
    await provide(w);
  },
});

export { expect };
