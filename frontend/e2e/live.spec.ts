// Live updates over plain HTTP/1.1, where a browser opens at most six connections to a host. A stream
// per tab would hold one each, so a seventh tab, and every later request from any tab, would wait for a
// free connection. Instead the tabs of a browser share one stream (shared/liveHub.ts): one tab holds it
// and passes its messages to the others. These tests open eight tabs and check that every one loads,
// that no request waits, that a card posted in one tab shows in the others, that another tab takes the
// stream over when its holder closes, and that signing out ends it. A last one holds the stream up while a
// page opens, and checks that the page still shows what changed meanwhile.
import { chromium } from "@playwright/test";
import type { BrowserContext, Page } from "@playwright/test";
import { test, expect, allow, settle, slowdown, PASSWORD, Watcher } from "./fixtures";

const TABS = 8;
/** How many of the tabs show the first board; the rest show the second. */
const ON_FIRST_BOARD = 6;
/** A tab whose page has not loaded in this long (scaled) is waiting for a connection. */
const LOAD_MS = 30_000;
/** A request answered more slowly than this (scaled for the engine) waited for a connection. */
const STALL_MS = 5_000;
/** A live update shows within this (scaled); the fallback poll would take 20 s. */
const LIVE_MS = 10_000;
/** Signing out ends the stream within this (scaled), well before the server's own 15 s recheck. */
const SIGN_OUT_MS = 5_000;
/** After signing out, no tab opens a stream again for this long (scaled): longer than a reconnect's 3 s. */
const QUIET_MS = 5_000;
/** Lee Park's initials, the name of the button that opens the user menu. */
const LEE_MENU = "LP";

/** How long the last test keeps the stream from answering: long enough to miss a change, short of the 20 s poll. */
const HELD_MS = 3_000;

/** The name under which the init script counts a page's open streams. */
const COUNTER = "openLiveStreams";

/**
 * The live-update streams the context's pages hold open, counted inside each page: an init script keeps
 * every EventSource the page makes, and one not CLOSED is open. (Counting requests would miss a stream
 * that ends when its page navigates away, which Playwright reports no end for.)
 */
class Streams {
  private constructor(private readonly context: BrowserContext) {}

  static async watch(context: BrowserContext): Promise<Streams> {
    await context.addInitScript((counter) => {
      const Native = window.EventSource;
      const made: EventSource[] = [];
      Object.assign(window, {
        EventSource: class extends Native {
          constructor(url: string | URL, init?: EventSourceInit) {
            super(url, init);
            made.push(this);
          }
        },
        [counter]: () => made.filter((s) => s.readyState !== Native.CLOSED).length,
      });
    }, COUNTER);
    return new Streams(context);
  }

  /** Each open page with how many streams it holds (a page in the middle of navigating holds none). */
  private async perPage(): Promise<[Page, number][]> {
    const pages = this.context.pages().filter((p) => !p.isClosed());
    const counts = await Promise.all(
      pages.map((p) =>
        p
          .evaluate((counter) => {
            const count = Reflect.get(window, counter) as (() => number) | undefined;
            return count ? count() : 0;
          }, COUNTER)
          .catch(() => 0),
      ),
    );
    return pages.map((p, i) => [p, counts[i] ?? 0]);
  }

  async count(): Promise<number> {
    return (await this.perPage()).reduce((n, [, c]) => n + c, 0);
  }

  /** Wait until exactly one stream is open, and return the page that holds it. */
  async expectOne(): Promise<Page> {
    await expect.poll(() => this.count(), { timeout: LIVE_MS * slowdown(), message: "one stream is open" }).toBe(1);
    const holder = (await this.perPage()).find(([, c]) => c > 0);
    if (!holder) throw new Error("The one open stream closed again");
    return holder[0];
  }
}

interface Call {
  method: string;
  path: string;
  body?: unknown;
  csrf?: string;
}

/** Call the API from `page`, in the browser (so a host name only the browser resolves works too). */
async function call<T>(page: Page, req: Call): Promise<T> {
  const { status, text } = await page.evaluate(async ({ method, path, body, csrf }) => {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (csrf) headers["X-CSRF-Token"] = csrf;
    const r = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, text: await r.text() };
  }, req);
  expect(status < 300, `${req.method} ${req.path}: ${status} ${text}`).toBeTruthy();
  return JSON.parse(text) as T;
}

/** Sign the context in as Lee, at `base`, and make two fresh boards in Lee's workspace; returns their URLs. */
async function twoBoards(context: BrowserContext, base: string, stamp: string): Promise<string[]> {
  const page = await context.newPage();
  await page.goto(`${base}/v1/health`);
  await call(page, { method: "POST", path: "/v1/auth/login", body: { email: "lee@demo.test", password: PASSWORD } });
  const me = await call<{ csrf_token: string; workspaces: { id: string }[] }>(page, { method: "GET", path: "/v1/me" });
  const ws = me.workspaces[0]!.id;
  const urls: string[] = [];
  for (const name of ["first", "second"]) {
    const board = await call<{ investigation: { id: string } }>(page, {
      method: "POST",
      path: `/v1/workspaces/${ws}/investigations`,
      body: { title: `E2E live ${name} ${stamp}` },
      csrf: me.csrf_token,
    });
    urls.push(`${base}/app/w/${ws}/i/${board.investigation.id}`);
  }
  await page.close();
  return urls;
}

interface Tab {
  page: Page;
  watcher: Watcher;
}

/** Open the tabs one after another, each waiting until its page has loaded (no spinner left). */
async function openTabs(context: BrowserContext, urls: string[]): Promise<Tab[]> {
  const tabs: Tab[] = [];
  for (const url of urls) {
    const page = await context.newPage();
    const watcher = new Watcher(page);
    await page.goto(url, { timeout: LOAD_MS * slowdown() }).catch((e: unknown) => {
      // With a stream per tab, six tabs hold the browser's six connections to the host.
      throw new Error(`Tab ${tabs.length + 1} of ${urls.length} did not load: ${String(e)}`);
    });
    await settle(page, watcher);
    await expect(page.getByRole("textbox", { name: "New card" })).toBeVisible();
    tabs.push({ page, watcher });
  }
  return tabs;
}

/** In every tab at once, how long a request takes to be answered. */
async function requestTimes(tabs: Tab[]): Promise<number[]> {
  return Promise.all(
    tabs.map(({ page }) =>
      page.evaluate(async () => {
        const started = performance.now();
        await (await fetch("/v1/me")).text();
        return performance.now() - started;
      }),
    ),
  );
}

/** Every tab shows live updates connected (so a change can only reach it live, not by the fallback poll). */
async function expectLive(tabs: Tab[]): Promise<void> {
  for (const { page } of tabs)
    await expect(page.getByTitle("Live updates connected")).toBeVisible({ timeout: LIVE_MS * slowdown() });
}

/** Post a note card from `tab`'s composer. */
async function post(tab: Tab, text: string): Promise<void> {
  const box = tab.page.getByRole("textbox", { name: "New card" });
  await box.fill(text);
  await box.press("Enter");
  await expect(tab.page.locator("article.bcard", { hasText: text })).toBeVisible();
}

/** The card shows in each of `tabs` without a reload, within the live-update time. */
async function expectCard(tabs: Tab[], text: string): Promise<void> {
  for (const { page } of tabs)
    await expect(page.locator("article.bcard", { hasText: text })).toBeVisible({ timeout: LIVE_MS * slowdown() });
}

/** The tab whose page holds the stream. */
function holderOf(tabs: Tab[], page: Page): Tab {
  const tab = tabs.find((t) => t.page === page);
  if (!tab) throw new Error("The stream is held by a page that is not one of the tabs");
  return tab;
}

/**
 * The journey both tests take: eight tabs on two boards, a card posted on each board, the holder of the
 * stream closed and a card posted again. Returns the tabs still open.
 */
async function eightTabs(context: BrowserContext, base: string): Promise<{ tabs: Tab[]; streams: Streams }> {
  const stamp = Date.now().toString(36);
  const streams = await Streams.watch(context);
  const [first, second] = await twoBoards(context, base, stamp);
  const urls = Array.from({ length: TABS }, (_, i) => (i < ON_FIRST_BOARD ? first! : second!));

  const tabs = await openTabs(context, urls);
  await streams.expectOne();
  const times = await requestTimes(tabs);
  expect(Math.max(...times), `request times in ms: ${times.map(Math.round).join(", ")}`).toBeLessThan(
    STALL_MS * slowdown(),
  );
  await expectLive(tabs);

  const onFirst = tabs.slice(0, ON_FIRST_BOARD);
  const onSecond = tabs.slice(ON_FIRST_BOARD);
  await post(onFirst[0]!, `First board, posted live ${stamp}`);
  await expectCard(onFirst.slice(1), `First board, posted live ${stamp}`);
  await post(onSecond[0]!, `Second board, posted live ${stamp}`);
  await expectCard(onSecond.slice(1), `Second board, posted live ${stamp}`);
  for (const t of tabs) t.watcher.expectNone();

  // The tab holding the stream closes: another takes it over, for the others' topics.
  const holder = holderOf(tabs, await streams.expectOne());
  await holder.page.close();
  const rest = tabs.filter((t) => t !== holder);
  const next = await streams.expectOne();
  expect(next.isClosed()).toBe(false);
  await expectLive(rest);
  const restOnFirst = rest.filter((t) => onFirst.includes(t));
  await post(restOnFirst[0]!, `After the handover ${stamp}`);
  await expectCard(restOnFirst.slice(1), `After the handover ${stamp}`);
  for (const t of rest) t.watcher.expectNone();
  return { tabs: rest, streams };
}

test("eight tabs share one live-update stream: each loads, none waits, and a post shows in the others", async ({
  browser,
  baseURL,
}) => {
  allow(240_000);
  const context = await browser.newContext();
  try {
    const { tabs, streams } = await eightTabs(context, baseURL!);

    // Signing out in a tab that does not hold the stream ends it in the tab that does, and no tab opens
    // another. (The other tabs may also go to the sign-in page, when a refetch finds the session gone.)
    const holder = await streams.expectOne();
    const leaving = tabs.find((t) => t.page !== holder)!.page;
    await leaving.getByRole("button", { name: LEE_MENU, exact: true }).click();
    await leaving.getByRole("button", { name: "Sign out" }).click();
    await leaving.waitForURL((u) => u.pathname === "/");
    await expect
      .poll(() => streams.count(), { timeout: SIGN_OUT_MS * slowdown(), message: "the stream has ended" })
      .toBe(0);
    await holder.waitForTimeout(QUIET_MS * slowdown()); // the absence of a reconnect takes a wait to see
    expect(await streams.count(), "no tab opened a stream again after signing out").toBe(0);
  } finally {
    await context.close();
  }
});

test("on a plain-HTTP host name, where browsers give no Web Locks, the tabs still share one stream", async ({
  browserName,
  baseURL,
}) => {
  test.skip(browserName !== "chromium", "Chromium alone maps a host name to this machine (--host-resolver-rules)");
  allow(240_000);
  // Not localhost, so not a secure context: Web Locks are missing, and the tabs choose their leader over
  // their BroadcastChannel (shared/liveElection.ts), as on an internal server reached by name over HTTP.
  const base = baseURL!.replace("127.0.0.1", "bluemeld.test");
  const browser = await chromium.launch({ args: ["--host-resolver-rules=MAP bluemeld.test 127.0.0.1"] });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const probe = await context.newPage();
    await probe.goto(`${base}/v1/health`);
    expect(await probe.evaluate(() => [window.isSecureContext, "locks" in navigator])).toEqual([false, false]);
    await probe.close();

    const { tabs } = await eightTabs(context, base);
    expect(tabs).toHaveLength(TABS - 1);
  } finally {
    await browser.close();
  }
});

test("a page whose live connection is slow to open still shows what changed before it did", async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext();
  try {
    const stamp = Date.now().toString(36);
    const [url] = await twoBoards(context, baseURL!, stamp);
    const board = new URL(url!).pathname.split("/").pop()!;
    const other = await context.newPage(); // the same person elsewhere: a page that follows nothing
    await other.goto("/v1/health");
    const me = await call<{ csrf_token: string }>(other, { method: "GET", path: "/v1/me" });

    let open = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      open = resolve;
    });
    await context.route("**/v1/stream?**", async (route) => {
      await held;
      await route.continue();
    });
    const [tab] = await openTabs(context, [url!]);
    const asked = Date.now();
    await call(other, {
      method: "POST",
      path: `/v1/investigations/${board}/cards`,
      body: { body: `Posted before it was live ${stamp}`, kind: "note" },
      csrf: me.csrf_token,
    });
    await expect(tab!.page.getByTitle("Live updates reconnecting; polling meanwhile")).toBeVisible();
    await tab!.page.waitForTimeout(Math.max(0, HELD_MS - (Date.now() - asked))); // a connection that takes its time

    open();
    await expectLive([tab!]);
    await expectCard([tab!], `Posted before it was live ${stamp}`);
    tab!.watcher.expectNone();
  } finally {
    await context.close();
  }
});
