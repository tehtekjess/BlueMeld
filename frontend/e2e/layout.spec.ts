// Layout that only real CSS shows: the component tests run without the stylesheets.
import type { Locator, Page } from "@playwright/test";
import { test, expect, signIn, settle } from "./fixtures";
import { atEveryWidth } from "./widths";

/** The tabs of an investigation's side pane: Summary, Events, TTP reports, Observables, Systems and Evidence. */
const SIDE_TABS = 6;

/** The tabs of the Intel cell's board reader: TTP reports, Events, Observables, Evidence, Actions and Summary. */
const READER_TABS = 6;

/** A strip of `total` tabs that keeps to its width: it doesn't scroll, no tab is cut off, and every tab is on it or
 * under More, whose name lists those under it ("More tabs: Systems, Evidence"). */
async function stripProblems(strip: Locator, total: number): Promise<string[]> {
  // the strip folds again after the window is resized (a ResizeObserver), a frame or two later in WebKit: let it
  // settle, then read every tab in one pass, so no handle to a tab that has just gone under More is left waiting
  await strip.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  const seen = await strip.evaluate((el) => ({
    sideways: el.scrollWidth > el.clientWidth + 1,
    cut: Array.from(el.querySelectorAll<HTMLElement>('[role="tab"]'))
      .filter((t) => t.getBoundingClientRect().left < 0 || t.getBoundingClientRect().right > window.innerWidth + 1)
      .map((t) => t.innerText),
    shown: el.querySelectorAll('[role="tab"]').length,
    under: el.querySelector('[aria-label^="More tabs: "]')?.getAttribute("aria-label") ?? "",
  }));
  const problems = seen.cut.map((name) => `${name} is cut off`);
  if (seen.sideways) problems.unshift("the tab strip scrolls sideways");
  // More names the tabs under it: "More tabs: Systems, Evidence"
  const hidden = seen.under ? seen.under.replace(/^More tabs: /, "").split(", ").length : 0;
  if (seen.shown + hidden !== total) problems.push(`${seen.shown + hidden} of ${total} tabs in reach`);
  return problems;
}

/** A search box sized like one line of text, not stretched by the column it sits in. */
const ONE_LINE_MAX_PX = 48;

async function boxHeight(box: Locator): Promise<number> {
  const rect = await box.boundingBox();
  if (!rect) throw new Error("the search box is not on screen");
  return rect.height;
}

/** The dialog with `title`, once it is open. */
async function dialog(page: Page, title: string | RegExp): Promise<Locator> {
  const d = page.getByRole("dialog", { name: title });
  await expect(d).toBeVisible();
  return d;
}

test("a picker's search box stays one line tall in a dialog (regression: an empty band under it)", async ({
  page,
  context,
  watcher,
}) => {
  await signIn(context, "lee");
  const me = (await (await context.request.get("/v1/me")).json()) as { workspaces: { id: string }[] };
  const ws = me.workspaces[0]!.id;
  const systems = (await (await context.request.get(`/v1/workspaces/${ws}/systems`)).json()) as { id: string }[];
  const boards = (await (await context.request.get(`/v1/workspaces/${ws}/investigations`)).json()) as {
    id: string;
    raw_status: string;
  }[];

  // a system's Merge into…: the system picker
  await page.goto(`/app/w/${ws}?view=map&system=${systems[0]!.id}`);
  await settle(page, watcher);
  await page.getByRole("button", { name: "Merge into…" }).click();
  const merge = await dialog(page, /^Merge .+ into…$/);
  expect(await boxHeight(merge.locator(".search-box"))).toBeLessThanOrEqual(ONE_LINE_MAX_PX);
  await page.keyboard.press("Escape");

  // a board's Link: the board search sits straight in the dialog body
  await page.goto(`/app/w/${ws}/i/${boards.find((b) => b.raw_status === "open")!.id}`);
  await settle(page, watcher);
  await page
    .getByRole("complementary", { name: "Investigation details" })
    .getByRole("button", { name: "Link", exact: true })
    .click();
  const link = await dialog(page, "Link another investigation");
  expect(await boxHeight(link.locator(".search-box"))).toBeLessThanOrEqual(ONE_LINE_MAX_PX);
  watcher.expectNone();
});

test("an investigation's side pane keeps every tab in reach at each width, and its strip never scrolls", async ({
  page,
  context,
  watcher,
}) => {
  await signIn(context, "lee");
  const me = (await (await context.request.get("/v1/me")).json()) as { workspaces: { id: string }[] };
  const ws = me.workspaces[0]!.id;
  const boards = (await (await context.request.get(`/v1/workspaces/${ws}/investigations`)).json()) as {
    id: string;
    raw_status: string;
  }[];
  await page.goto(`/app/w/${ws}/i/${boards.find((b) => b.raw_status === "open")!.id}`);
  await settle(page, watcher);
  const pane = page.getByRole("complementary", { name: "Investigation details" });
  const more = pane.getByRole("button", { name: /^More tabs/ });

  // the strip itself: the Summary has switches that are tabs too
  expect(await atEveryWidth(page, () => stripProblems(pane.locator(".side-tabs"), SIDE_TABS))).toEqual([]);

  // a tab picked from More by keyboard opens on the strip, in place of the last one that fitted, with the focus on it
  await page.setViewportSize({ width: 1000, height: 800 });
  await expect(more).toBeVisible();
  await more.press("Enter");
  await page
    .locator(".menu")
    .getByRole("button", { name: /^Evidence/ })
    .press("Enter");
  await expect(pane.getByRole("tab", { name: /^Evidence/ })).toHaveAttribute("aria-selected", "true");
  await expect(pane.getByRole("tab", { name: /^Evidence/ })).toBeFocused();
  watcher.expectNone();
});

test("the Intel cell's board reader keeps every tab in reach at each width, and its strip never scrolls", async ({
  page,
  context,
  watcher,
}) => {
  await signIn(context, "ivy");
  const boards = (await (await context.request.get("/v1/intel/investigations")).json()) as { id: string }[];
  await page.goto(`/intel/b/${boards[0]!.id}`);
  await settle(page, watcher);

  expect(await atEveryWidth(page, () => stripProblems(page.locator(".reader-tabs"), READER_TABS))).toEqual([]);
  watcher.expectNone();
});

test("every area's top navigation keeps each link in reach at each width, and never scrolls", async ({
  page,
  context,
  watcher,
}) => {
  for (const [who, path] of [
    ["lee", "/app/"],
    ["ivy", "/intel/"],
    ["mara", "/management/"],
  ] as const) {
    await signIn(context, who);
    await page.goto(path);
    await settle(page, watcher);
    const nav = page.getByRole("navigation", { name: "Main" });
    const total = await nav.evaluate(
      (el) => el.querySelectorAll(".topnav-ruler > .topnav-item").length - 1, // the ruler holds every link, then More
    );

    const found = await atEveryWidth(page, async () => {
      await nav.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      const seen = await nav.evaluate((el) => ({
        sideways: el.scrollWidth > el.clientWidth + 1,
        cut: Array.from(el.querySelectorAll<HTMLElement>(":scope > a, :scope .topnav-more"))
          .filter((a) => a.getBoundingClientRect().right > window.innerWidth + 1)
          .map((a) => a.innerText),
        shown: el.querySelectorAll(":scope > a").length,
        under: el.querySelector('[aria-label^="More: "]')?.getAttribute("aria-label") ?? "",
      }));
      const hidden = seen.under ? seen.under.replace(/^More: /, "").split(", ").length : 0;
      const problems = seen.cut.map((name) => `${who}: ${name} is cut off`);
      if (seen.sideways) problems.push(`${who}: the navigation scrolls sideways`);
      if (seen.shown + hidden !== total) problems.push(`${who}: ${seen.shown + hidden} of ${total} links in reach`);
      return problems;
    });
    expect(found).toEqual([]);
  }
  watcher.expectNone();
});
