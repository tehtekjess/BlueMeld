// The network map at 2,000 systems in a real browser, where the stylesheets act on what the map decides to draw
// (src/shared/map/canvasView.ts): zoomed far out, off screen and while the camera moves, and whether a zoom and a pan
// keep up with the screen. The component tests run without the stylesheets and without drawing, so this is where both
// are seen. The map is a generated network (src/shared/map/scaleTestKit.ts) served in place of the workspace's own, so
// every engine draws the same one.
import type { BrowserContext, Page } from "@playwright/test";
import { generatedMap, LARGE, systemId } from "../src/shared/map/scaleTestKit";
import type { Engine } from "./engines";
import { allow, expect, settle, signIn, test, type Watcher } from "./fixtures";

const MAP = generatedMap(LARGE);
/** The workspace map's data, whatever layers are asked for (not its sub-paths, such as saved positions). */
const MAP_URL = /\/v1\/workspaces\/[^/]+\/map(\?|$)/;
/** A system in the middle of blue space, with neighbours on every side. */
const MIDDLE = 1000;
/** A system at the far left of the map, in red space: off screen once zoomed in on the middle. */
const FAR_LEFT = 0;

/** The longest a typical frame (the median) may take while looking around the map zoomed in, on a laptop's screen.
 * Measured in this test, against the map drawing everything as it did before:
 * - Chromium, its CPU slowed as a laptop's (below): 17 ms against 83 to 100 ms;
 * - WebKit: 70 ms against 385 ms;
 * - Firefox's test build draws at most about 32 frames a second either way, so its budget catches only a collapse. The
 *   other tests here (lines drawn solid, and systems off screen not drawn) are what cover it. */
const FRAME_BUDGET_MS: Readonly<Record<Engine, number>> = { chromium: 50, firefox: 100, webkit: 150 };
/** Windows' usual display scaling on a laptop: half as many pixels again to draw each way. */
const LAPTOP_SCALING = 1.5;
/** How many times slower than this desktop's a laptop's CPU is taken to be. At full speed here, Chromium kept up even
 * with the map drawing everything, so only a slowed CPU tells the two apart. */
const LAPTOP_CPU_SLOWDOWN = 4;
/** Loading and drawing 2,000 systems, then looking around, as Chromium needs it (scaled for the slower engines). */
const TEST_MS = 120_000;

/** Lee's workspace map, drawn from the generated network, seen whole. */
async function openMap(page: Page, context: BrowserContext, watcher: Watcher): Promise<void> {
  allow(TEST_MS);
  await signIn(context, "lee");
  const me = (await (await context.request.get("/v1/me")).json()) as { workspaces: { id: string }[] };
  await page.route(MAP_URL, (route) => route.fulfill({ json: MAP }));
  await page.goto(`/app/w/${me.workspaces[0]!.id}?view=map`);
  await settle(page, watcher);
  await expect(page.locator(".nm-node")).toHaveCount(LARGE.systems);
  await stillness(page);
}

/** Wait until the map has stopped moving. */
async function stillness(page: Page): Promise<void> {
  await expect(page.locator(".nm-root")).not.toHaveClass(/nm-moving/);
}

/** Zoom in on the middle system as a person would, by finding it, then clear the search (the camera stays). */
async function zoomInOnTheMiddle(page: Page): Promise<void> {
  const search = page.getByPlaceholder("Find a system, address, or role");
  await search.fill(`WKS-0${MIDDLE}`);
  await expect(page.locator(".nm-root")).not.toHaveClass(/nm-far/);
  await search.fill("");
  await expect(page.locator(".nm-root")).not.toHaveClass(/nm-has-hl/);
  await stillness(page);
}

const system = (page: Page, n: number) => page.locator(`.nm-node[data-id="${systemId(n)}"]`);

/** How near the map's right edge a system is clicked: inside the room the live map keeps there for the device key
 * (`useMapCanvas.ts`), where a system counts as off screen for the keyboard's focus. */
const NEAR_THE_RIGHT_EDGE_PX = 200;

/** A system drawn near the map's right edge, above the device key, and where on the page its badge's middle is. */
function systemNearTheRightEdge(page: Page): Promise<{ id: string; x: number; y: number }> {
  return page.evaluate((near) => {
    const map = document.querySelector(".nm-svg")!.getBoundingClientRect();
    for (const g of Array.from(document.querySelectorAll<SVGGElement>(".nm-node:not(.nm-culled)"))) {
      const r = g.querySelector(".nm-shape")!.getBoundingClientRect();
      const [x, y] = [r.x + r.width / 2, r.y + r.height / 2];
      const nearTheEdge = x > map.right - near && r.right < map.right && y > map.top + map.height / 4;
      if (nearTheEdge && y < map.top + map.height / 2 && g.contains(document.elementFromPoint(x, y)))
        return { id: g.dataset.id!, x, y };
    }
    throw new Error("No system drawn near the map's right edge");
  }, NEAR_THE_RIGHT_EDGE_PX);
}

/** The camera the map is drawn with: its viewport's transform. */
const camera = (page: Page) => page.locator(".nm-viewport").getAttribute("transform");

/** A point on the map's empty background, where a drag pans. */
function backgroundPoint(page: Page): Promise<[number, number]> {
  return page.evaluate(() => {
    for (let y = 200; y < 800; y += 23)
      for (let x = 100; x < 1300; x += 19) {
        const e = document.elementFromPoint(x, y);
        if (e?.classList.contains("nm-svg") || e?.classList.contains("nm-band-bg")) return [x, y];
      }
    throw new Error("No empty background on screen to drag the map by");
  });
}

/** Zoom in and out with the wheel, then drag the map across and back, as a person looking around would; the time
 * between the frames the page drew meanwhile, in milliseconds. */
async function lookAround(page: Page): Promise<number[]> {
  const [x, y] = await backgroundPoint(page);
  await page.evaluate(() => {
    const w = window as unknown as { frameGaps: number[]; framing: boolean };
    w.frameGaps = [];
    w.framing = true;
    let last = performance.now();
    const tick = (now: number) => {
      w.frameGaps.push(now - last);
      last = now;
      if (w.framing) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.mouse.move(x, y);
  for (const dy of [-120, -120, -120, -120, 120, 120, 120, 120]) await page.mouse.wheel(0, dy);
  await page.mouse.down();
  for (const step of [...Array.from({ length: 20 }, (_, i) => i + 1), ...Array.from({ length: 20 }, (_, i) => 19 - i)])
    await page.mouse.move(x + step * 10, y + step * 4);
  await page.mouse.up();
  return page.evaluate(() => {
    const w = window as unknown as { frameGaps: number[]; framing: boolean };
    w.framing = false;
    return w.frameGaps.slice(1);
  });
}

/** Slow the CPU as a laptop's, where the engine can (Chromium only). */
async function slowLikeALaptop(page: Page, context: BrowserContext, engine: Engine): Promise<void> {
  if (engine !== "chromium") return;
  const cdp = await context.newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: LAPTOP_CPU_SLOWDOWN });
}

/** Whether the map is marked moving, how a stored edge is dashed, and whether a system takes the pointer; first
 * turning the wheel over the map, when asked, so the look comes before the turn's frame is over. */
function looks(page: Page, { turnTheWheel }: { turnTheWheel: boolean }) {
  return page.evaluate((turn) => {
    const svg = document.querySelector(".nm-svg")!;
    const wheel = { deltaY: -100, clientX: 700, clientY: 450, bubbles: true, cancelable: true };
    if (turn) svg.dispatchEvent(new WheelEvent("wheel", wheel));
    return {
      moving: document.querySelector(".nm-root")!.classList.contains("nm-moving"),
      dashes: getComputedStyle(document.querySelector(".nm-static")!).strokeDasharray,
      pointer: getComputedStyle(document.querySelector(".nm-node")!).pointerEvents,
    };
  }, turnTheWheel);
}

function median(xs: readonly number[]): number {
  const sorted = [...xs].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

test("zoomed far out, a system is drawn as its badge alone: no icon, name or count", async ({
  page,
  context,
  watcher,
}) => {
  await openMap(page, context, watcher);

  const parts = await system(page, FAR_LEFT).evaluate((g) => {
    const display = (selector: string) => getComputedStyle(g.querySelector(selector)!).display;
    return {
      shape: display(".nm-shape"),
      icon: display(".nm-icon"),
      name: display(".nm-label"),
      count: display(".nm-badge text"),
    };
  });

  await expect(page.locator(".nm-root")).toHaveClass(/nm-far/);
  expect(parts).toEqual({ shape: "inline", icon: "none", name: "none", count: "none" });
  watcher.expectNone();
});

test("edges, lines and halos are faded by their stroke and fill, never as layers of their own", async ({
  page,
  context,
  watcher,
}) => {
  await openMap(page, context, watcher);

  const faded = await page.evaluate(() => {
    const all = Array.from(document.querySelectorAll(".nm-static, .nm-edge, .nm-line, .nm-halo"));
    return {
      layers: all.filter((e) => getComputedStyle(e).opacity !== "1").length,
      edgeStroke: getComputedStyle(document.querySelector(".nm-edge.kind-connection")!).strokeOpacity,
    };
  });

  expect(faded).toEqual({ layers: 0, edgeStroke: "0.75" });
  watcher.expectNone();
});

test("while the map moves, lines are drawn solid and nothing on it reacts to the pointer, until it stops", async ({
  page,
  context,
  watcher,
}) => {
  await openMap(page, context, watcher);

  const moving = await looks(page, { turnTheWheel: true });
  await stillness(page);
  const still = await looks(page, { turnTheWheel: false });

  expect(moving).toEqual({ moving: true, dashes: "none", pointer: "none" });
  expect([still.dashes === "none", still.pointer === "none"]).toEqual([false, false]);
  watcher.expectNone();
});

test("zoomed in, systems well off screen are not drawn", async ({ page, context, watcher }) => {
  await openMap(page, context, watcher);

  await zoomInOnTheMiddle(page);

  await expect(system(page, FAR_LEFT).locator(".nm-body")).toBeHidden();
  expect(await page.locator(".nm-node:not(.nm-culled)").count()).toBeLessThan(LARGE.systems / 4);
  watcher.expectNone();
});

test("zoomed in, a system off screen that takes the focus is drawn and brought into view", async ({
  page,
  context,
  watcher,
}) => {
  await openMap(page, context, watcher);
  await zoomInOnTheMiddle(page);

  await system(page, FAR_LEFT).focus();

  await expect(system(page, FAR_LEFT).locator(".nm-body")).toBeVisible();
  await expect(system(page, FAR_LEFT)).toBeInViewport();
  watcher.expectNone();
});

test("a click on a system near the map's right edge picks it where it is (regression: the focus the click gave it moved the map)", async ({
  page,
  context,
  watcher,
}) => {
  await openMap(page, context, watcher);
  await zoomInOnTheMiddle(page);
  const near = await systemNearTheRightEdge(page);
  const before = await camera(page);

  await page.keyboard.down("Shift");
  await page.mouse.click(near.x, near.y);
  await page.keyboard.up("Shift");

  await expect(page.locator(`.nm-node[data-id="${near.id}"]`)).toHaveClass(/\bsel\b/);
  await stillness(page);
  expect(await camera(page)).toBe(before);
  watcher.expectNone();
});

test.describe("on a laptop's screen, scaled to 150%", () => {
  test.use({ deviceScaleFactor: LAPTOP_SCALING });

  test("zoomed in, the map keeps up with a zoom and a pan", async ({ page, context, watcher, browserName }) => {
    await openMap(page, context, watcher);
    await zoomInOnTheMiddle(page);

    await slowLikeALaptop(page, context, browserName);
    const gaps = await lookAround(page);

    expect(median(gaps)).toBeLessThanOrEqual(FRAME_BUDGET_MS[browserName]);
    watcher.expectNone();
  });
});
