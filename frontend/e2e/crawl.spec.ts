// Crawl every page each demo user can reach by following links from their area's start page,
// and fail on any sign of a defect: an uncaught exception, a crashed page (error boundary), a
// failed load, a server error, an unexpected 4xx from the API, or a spinner that never stops.
// Up to two pages per route pattern are visited, so the crawl stays fast as data grows.
// Each page is also checked for accessibility (WCAG 2.1 A and AA, e2e/a11y.ts), in the light and (in
// Chromium) the dark theme: a serious or critical violation fails the crawl unless e2e/a11y-known.json lists it.
import type { APIRequestContext } from "@playwright/test";
import { THEMES, blocking, loadKnown, save, scanThemes, summarize, type A11yViolation, type Theme } from "./a11y";
import { test, expect, allow, signIn, settle, USERS, type Who } from "./fixtures";

const MAX_PAGES = 90;
const PER_PATTERN = 2;
/** The themes checked for accessibility in each engine. Colour contrast doesn't depend on the engine, so the
 * slower engines (the release profile) check the light theme only. */
const A11Y_THEMES: Readonly<Record<string, readonly Theme[]>> = { chromium: THEMES };

/** Views that are reached by buttons or tabs rather than links. */
const EXTRA: Partial<Record<Who, (path: string) => string[]>> = {
  lee: (p) => (/^\/app\/w\/[^/]+\/?$/.test(p) ? [`${p}?view=mindmap`, `${p}?view=map`] : []),
  alice: (p) => (/^\/app\/w\/[^/]+\/?$/.test(p) ? [`${p}?view=mindmap`, `${p}?view=map`] : []),
  bob: (p) => (/^\/app\/w\/[^/]+\/?$/.test(p) ? [`${p}?view=mindmap`, `${p}?view=map`] : []),
  ian: (p) =>
    p === "/intel/"
      ? ["/intel/queue?view=all", "/intel/cop?tab=systems", "/intel/cop?tab=links", "/intel/cop?tab=releases"]
      : [],
  ivy: (p) => (p === "/intel/" ? ["/intel/queue?view=all", "/intel/cop?tab=releases"] : []),
  mara: (p) => (p === "/management/" ? ["/management/?by=team"] : []),
  casey: (p) => (p === "/management/" ? ["/management/?by=team"] : []),
};

/** A list from the API, or [] when the request fails: seeds are a bonus, not a requirement. */
async function getList<T>(request: APIRequestContext, path: string): Promise<T[]> {
  const r = await request.get(path);
  return r.ok() ? ((await r.json()) as T[]) : [];
}

async function myWorkspaces(request: APIRequestContext): Promise<{ id: string }[]> {
  const r = await request.get("/v1/me");
  if (!r.ok()) return [];
  const me = (await r.json()) as { workspaces?: { id: string }[] };
  return me.workspaces ?? [];
}

/** A team member's boards, TTP drawers and system panels. */
async function investigatorSeeds(request: APIRequestContext): Promise<string[]> {
  const out: string[] = [];
  for (const ws of await myWorkspaces(request)) {
    const boards = await getList<{ id: string }>(request, `/v1/workspaces/${ws.id}/investigations`);
    for (const b of boards.slice(0, 5)) {
      out.push(`/app/w/${ws.id}/i/${b.id}`);
      const ttps = await getList<{ id: string }>(request, `/v1/investigations/${b.id}/ttp-reports`);
      if (ttps[0]) out.push(`/app/w/${ws.id}/i/${b.id}?ttp=${ttps[0].id}`);
    }
    const systems = await getList<{ id: string }>(request, `/v1/workspaces/${ws.id}/systems`);
    if (systems[0]) out.push(`/app/w/${ws.id}?view=map&system=${systems[0].id}`);
  }
  return out;
}

/** The Intel cell's boards and versions. */
async function intelSeeds(request: APIRequestContext): Promise<string[]> {
  const out: string[] = [];
  const boards = await getList<{ id: string }>(request, "/v1/intel/investigations");
  for (const b of boards.slice(0, 4)) out.push(`/intel/b/${b.id}`);
  const versions = await getList<{ id: string; ttp_report_id: string }>(request, "/v1/versions");
  for (const v of versions.slice(0, 3)) out.push(`/intel/versions/${v.id}`, `/intel/t/${v.ttp_report_id}/version`);
  return out;
}

/** Pages reached by clicking rows (not links): boards, the TTP drawer, the system panel. */
async function seeds(who: Who, request: APIRequestContext): Promise<string[]> {
  if (USERS[who] === "/app/") return investigatorSeeds(request);
  if (USERS[who] === "/intel/") return intelSeeds(request);
  return [];
}

function routePattern(u: URL): string {
  const path = u.pathname
    .split("/")
    .map((s) => (/^[a-z]+_[0-9A-Z]{20,}$/.test(s) || /^\d+$/.test(s) || /^T\d{4}(\.\d{3})?$/.test(s) ? ":id" : s))
    .join("/");
  const keys = [...u.searchParams.keys()].sort().join("&");
  return keys ? `${path}?${keys}` : path;
}

/** The crawl's state: the pages queued, seen and visited, and how many of each route pattern were queued. */
class Crawl {
  readonly visited: string[] = [];
  private readonly queue: string[];
  private readonly seen = new Set<string>();
  private readonly perPattern: Map<string, number>;

  constructor(
    private readonly root: string,
    seeded: string[],
  ) {
    this.queue = [root, ...seeded];
    this.perPattern = new Map([[routePattern(new URL(root, "http://x")), 1]]);
  }

  /** The next page to visit, or undefined when the queue is empty or the crawl has visited enough. */
  next(): string | undefined {
    while (this.queue.length && this.visited.length < MAX_PAGES) {
      const target = this.queue.shift()!;
      if (this.seen.has(target)) continue;
      this.seen.add(target);
      return target;
    }
    return undefined;
  }

  /** Record the page the browser landed on (after any redirect). */
  arrived(here: URL): void {
    this.seen.add(here.pathname + here.search);
    this.visited.push(here.pathname + here.search);
  }

  /** Queue a link found on `here`, unless it leaves the area, was seen, or its pattern is full. */
  offer(h: string, here: URL): void {
    if (!h || h.startsWith("#") || h.startsWith("mailto:")) return;
    const u = new URL(h, here);
    if (!this.wants(u, here)) return;
    const pat = routePattern(u);
    const n = this.perPattern.get(pat) ?? 0;
    if (n >= PER_PATTERN) return;
    this.perPattern.set(pat, n + 1);
    this.queue.push(u.pathname + u.search);
  }

  private wants(u: URL, here: URL): boolean {
    if (u.origin !== here.origin || !u.pathname.startsWith(this.root)) return false;
    const key = u.pathname + u.search;
    if (this.seen.has(key) || this.queue.includes(key)) return false;
    return !u.searchParams.has("system") && !u.searchParams.has("ttp"); // drawers: seeded instead
  }
}

for (const who of Object.keys(USERS) as Who[]) {
  test(`${who}: every reachable page renders without errors`, async ({ page, context, watcher, browserName }) => {
    allow(300_000);
    await signIn(context, who);
    const known = loadKnown();
    const a11y: A11yViolation[] = [];
    const crawl = new Crawl(USERS[who], await seeds(who, context.request));
    for (let target = crawl.next(); target !== undefined; target = crawl.next()) {
      await page.goto(target);
      await settle(page, watcher);
      const here = new URL(page.url());
      crawl.arrived(here);
      const themes = A11Y_THEMES[browserName] ?? ["light"];
      a11y.push(...(await scanThemes(page, { user: who, browser: browserName }, known, themes)));
      const hrefs = await page.$$eval("a[href]", (as) => as.map((a) => a.getAttribute("href") || ""));
      for (const h of [...hrefs, ...(EXTRA[who]?.(here.pathname) ?? [])]) crawl.offer(h, here);
    }
    const { visited } = crawl;
    test.info().annotations.push({ type: "pages", description: `${visited.length}: ${visited.join(", ")}` });
    save(test.info(), who, a11y);
    expect(visited.length, "the crawl should reach more than the start page").toBeGreaterThan(2);
    watcher.expectNone();
    const failing = blocking(a11y);
    // The count, not the list: a diff of hundreds of records is slow and unreadable; the message lists them.
    const message = `serious or critical accessibility violations (WCAG 2.1 AA):\n${summarize(failing)}`;
    expect(failing.length, message).toBe(0);
  });
}
