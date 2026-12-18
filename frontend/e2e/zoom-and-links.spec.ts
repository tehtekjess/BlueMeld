// Zooming by clicking a map's background, the mind map zoomed far out, and links between two values, in a real
// browser: the click counts come from the browser itself, and the stylesheets act on what is drawn and measured. The
// component tests fake the counts and run without the stylesheets.
import type { BrowserContext, Page } from "@playwright/test";
import { expect, settle, signIn, test, type Watcher } from "./fixtures";

/** One zoom step: the network map's and the mind map's. */
const MAP_STEP = 1.3;
const CHART_STEP = 1.25;
/** Longer than a camera move (650 ms on the network map), and long enough for the browser to count a new sequence. */
const SETTLE_MS = 900;
/** How long a hand holds each click of a quick run down, and lets it up: long enough for a frame of the step under
 * way to be drawn while the next click is held. */
const PRESS_MS = 60;
/** A search box sized like one line of text, not stretched by the column it sits in. */
const ONE_LINE_MAX_PX = 48;
/** Two measurements of one text this close are the same length: what floating point leaves. */
const SAME_LENGTH_PX = 0.01;

interface Me {
  workspaces: { id: string }[];
  csrf_token: string;
}

async function me(context: BrowserContext): Promise<Me> {
  return (await (await context.request.get("/v1/me")).json()) as Me;
}

/** The scale of the zoom an svg's layer is drawn with ("… scale(k)"). */
function scaleOf(page: Page, layer: string): Promise<number> {
  return page.evaluate((sel) => {
    const t = document.querySelector(sel)?.getAttribute("transform") ?? "";
    return Number(/scale\(([\d.]+)\)/.exec(t)?.[1] ?? "1");
  }, layer);
}

/** A point on the map that is background (by `isBackground`, run in the page), found by scanning the svg. */
async function backgroundPoint(
  page: Page,
  svg: string,
  background: readonly string[],
): Promise<{ x: number; y: number }> {
  const at = await page.evaluate(
    ({ svg: sel, background: classes }) => {
      const map = document.querySelector(sel)!;
      const r = map.getBoundingClientRect();
      for (let y = r.top + r.height * 0.3; y < r.bottom - 20; y += 17) {
        for (let x = r.left + r.width * 0.3; x < r.right - 20; x += 17) {
          const el = document.elementFromPoint(x, y);
          if (el === map || classes.some((c) => el?.classList.contains(c))) return { x, y };
        }
      }
      return null;
    },
    { svg, background },
  );
  if (!at) throw new Error(`no background on ${svg}`);
  return at;
}

/** Clicks `times` times at `at` as one quick sequence at a hand's pace (Shift held with `shift`), then lets the
 * camera stop. */
async function clickAway(page: Page, at: { x: number; y: number }, times: number, shift = false): Promise<void> {
  if (shift) await page.keyboard.down("Shift");
  await page.mouse.click(at.x, at.y, { clickCount: times, delay: PRESS_MS });
  if (shift) await page.keyboard.up("Shift");
  await page.waitForTimeout(SETTLE_MS);
}

interface Value {
  id: string;
  value: string;
}

/** An open board of `ws` with two values or more: earlier tests start boards with none. */
async function boardWithValues(context: BrowserContext, ws: string): Promise<{ board: string; values: Value[] }> {
  const boards = (await (await context.request.get(`/v1/workspaces/${ws}/investigations`)).json()) as {
    id: string;
    raw_status: string;
  }[];
  for (const { id } of boards.filter((b) => b.raw_status === "open")) {
    const values = (await (await context.request.get(`/v1/investigations/${id}/observables`)).json()) as Value[];
    if (values.length >= 2) return { board: id, values };
  }
  throw new Error("no open board with two values");
}

async function openBoardOrMap(page: Page, context: BrowserContext, watcher: Watcher, view: string): Promise<string> {
  await signIn(context, "lee");
  const ws = (await me(context)).workspaces[0]!.id;
  await page.goto(`/app/w/${ws}?view=${view}`);
  await settle(page, watcher);
  return ws;
}

/** Zooms the mind map out a step at a time until it shows its overview. */
async function zoomOutToOverview(page: Page): Promise<void> {
  const svg = page.locator("svg.lc-svg");
  while (!((await svg.getAttribute("class")) ?? "").includes("overview")) {
    await page.getByRole("button", { name: "Zoom out" }).click();
  }
}

/** The measured length of each value's type and text on the mind map, in the order they are drawn. */
function valueTextLengths(page: Page): Promise<number[]> {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll<SVGTextElement>("g.lc-node.observable text")).map((t) =>
      t.getComputedTextLength(),
    ),
  );
}

test.describe("clicking a map's background", () => {
  test("on the network map, each further click in a quick sequence zooms a step, and with Shift out (regression: a frame drawn while a click was held stopped the step)", async ({
    page,
    context,
    watcher,
  }) => {
    await openBoardOrMap(page, context, watcher, "map");
    const at = await backgroundPoint(page, ".nm-svg", ["nm-band-bg", "nm-subnet"]);
    const k0 = await scaleOf(page, ".nm-viewport");

    await clickAway(page, at, 3);
    expect(await scaleOf(page, ".nm-viewport")).toBeCloseTo(k0 * MAP_STEP * MAP_STEP, 3);
    await clickAway(page, at, 2, true);

    expect(await scaleOf(page, ".nm-viewport")).toBeCloseTo(k0 * MAP_STEP, 3);
    watcher.expectNone();
  });

  test("on the mind map, each further click in a quick sequence zooms a step, and with Shift out (regression: a frame drawn while a click was held stopped the step)", async ({
    page,
    context,
    watcher,
  }) => {
    await openBoardOrMap(page, context, watcher, "mindmap");
    await expect(page.locator("g.lc-node").first()).toBeVisible();
    const at = await backgroundPoint(page, "svg.lc-svg", ["lc-hull"]);
    const k0 = await scaleOf(page, "svg.lc-svg > g");

    await clickAway(page, at, 4);
    expect(await scaleOf(page, "svg.lc-svg > g")).toBeCloseTo(k0 * CHART_STEP ** 3, 3);
    await clickAway(page, at, 2, true);

    expect(await scaleOf(page, "svg.lc-svg > g")).toBeCloseTo(k0 * CHART_STEP ** 2, 3);
    watcher.expectNone();
  });
});

test("the mind map measures its text while zoomed far out (regression: hidden text measured nothing)", async ({
  page,
  context,
  watcher,
}) => {
  await openBoardOrMap(page, context, watcher, "mindmap");
  await expect(page.locator("g.lc-node").first()).toBeVisible();
  await zoomOutToOverview(page);

  // each group's name, at screen size: its chip as wide as its text and the padding
  const chips = await page.evaluate(() =>
    Array.from(document.querySelectorAll<SVGGElement>("g.lc-olabel:not(.hidden)")).map((g) => {
      const len = (sel: string) => g.querySelector<SVGTextElement>(sel)!.getComputedTextLength();
      return Number(g.querySelector("rect")!.getAttribute("width")) - Math.max(len("text.name"), len("text.meta"));
    }),
  );
  expect(chips.length).toBeGreaterThan(0);
  for (const padding of chips) expect(padding).toBeCloseTo(24, 0);

  // drawn again while zoomed out, then seen up close: each value's pill fits its text
  await page.getByRole("checkbox", { name: "Suggested links" }).click();
  await page.getByRole("button", { name: "Fit everything" }).click();
  await page.waitForTimeout(SETTLE_MS);
  const pills = await page.evaluate(() =>
    Array.from(document.querySelectorAll<SVGGElement>("g.lc-node.observable")).map((g) => {
      const len = (sel: string) => g.querySelector<SVGTextElement>(sel)!.getComputedTextLength();
      return Number(g.querySelector("rect")!.getAttribute("width")) - len("text.ty") - len("text.v");
    }),
  );
  expect(pills.length).toBeGreaterThan(0);
  for (const extra of pills) expect(extra).toBeCloseTo(34, 0);
  watcher.expectNone();
});

test("a value's text measures the same at every zoom, so the pill drawn for it fits it however far the map is zoomed (regression: the text was laid out at its zoomed size)", async ({
  page,
  context,
  watcher,
}) => {
  await openBoardOrMap(page, context, watcher, "mindmap");
  await expect(page.locator("g.lc-node.observable").first()).toBeVisible();
  const near = await valueTextLengths(page);
  await zoomOutToOverview(page);
  const far = await valueTextLengths(page);

  expect(far).toHaveLength(near.length);
  const moved = far.map((length, i) => Math.abs(length - near[i]!));
  expect(Math.max(...moved), "how far a value's text length moves with the zoom (px)").toBeLessThan(SAME_LENGTH_PX);
  watcher.expectNone();
});

test("Link to another value: its search is one line, and a value's links sit on one line in its row (regression: a band and a column)", async ({
  page,
  context,
  watcher,
}) => {
  await signIn(context, "lee");
  const { workspaces, csrf_token } = await me(context);
  const ws = workspaces[0]!.id;
  const { board, values } = await boardWithValues(context, ws);
  const [a, b] = values;
  const linked = await context.request.post(`/v1/observables/${a!.id}/relations`, {
    data: { to_id: b!.id, verb: "related_to", note: "seen together" },
    headers: { "X-CSRF-Token": csrf_token },
  });
  expect(linked.ok()).toBe(true);

  await page.goto(`/app/w/${ws}/i/${board}`);
  await settle(page, watcher);
  await page
    .getByRole("tab", { name: /^Observables/ })
    .first()
    .click();
  await page.mouse.move(0, 0); // a mouse resting on the tab opens its tooltip, over the row clicked below
  const links = page.getByRole("list", { name: `How ${a!.value} relates to other values` });
  const line = await links.getByRole("listitem").first().boundingBox();
  expect(line?.height ?? 0).toBeLessThanOrEqual(24);

  const row = page.locator(".obs-list > li").filter({ has: links });
  await row.getByRole("button", { name: "Link…" }).click();
  const dialog = page.getByRole("dialog", { name: `Link ${a!.value} to another value` });
  await expect(dialog).toBeVisible();
  expect((await dialog.locator(".search-box").boundingBox())?.height ?? 0).toBeLessThanOrEqual(ONE_LINE_MAX_PX);
  await expect(dialog.getByRole("textbox", { name: "The other value" })).toBeFocused();
  await page.keyboard.press("Escape");
  watcher.expectNone();
});
