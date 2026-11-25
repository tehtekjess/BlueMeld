// Checking a page at the widths the app supports (docs/style/ux.md §3, docs/style/testing.md §8): what only a browser
// with the real stylesheets shows, so component tests can't.
/// <reference lib="dom" />
import type { Locator, Page } from "@playwright/test";

/** The usual desktop, a laptop, one width inside each breakpoint band, and the narrowest the app supports. */
export const WIDTHS = [1440, 1280, 1000, 800, 720] as const;

/** A laptop window's height, so a dialog's buttons are judged as they are seen. */
const HEIGHT = 800;

/** At most this many elements are named in one problem, to keep the message readable. */
const NAMED = 5;

/** The page's layout problems at the current width: the page or its scrolling frame scrolling sideways, and visible
 * elements that reach past the window's right edge without a scrolling container of their own. */
export async function layoutProblems(page: Page): Promise<string[]> {
  return page.evaluate((named) => {
    const out: string[] = [];
    const width = document.documentElement.clientWidth;
    const frames = [document.documentElement, ...Array.from(document.querySelectorAll<HTMLElement>(".ws-outlet"))];
    for (const el of frames) {
      if (el.scrollWidth > el.clientWidth + 1)
        out.push(`${el.tagName.toLowerCase()} scrolls sideways (${el.scrollWidth}px in ${el.clientWidth}px)`);
    }
    const scrolls = (e: Element): boolean => /auto|scroll|hidden|clip/.test(getComputedStyle(e).overflowX);
    const clipped = (e: Element): boolean => {
      for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) if (scrolls(p)) return true;
      return false;
    };
    const past = Array.from(document.querySelectorAll<HTMLElement>("main *, .page *")).filter((e) => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.right > width + 1 && !clipped(e);
    });
    if (past.length)
      out.push(
        `${past.length} element(s) reach past the right edge: ${past
          .slice(0, named)
          .map((e) => `${e.tagName.toLowerCase()}.${e.className}`)
          .join(", ")}`,
      );
    return out;
  }, NAMED);
}

/** Whether the element is wholly inside the window's width (it may be below the fold). */
export async function withinWidth(target: Locator): Promise<boolean> {
  const box = await target.boundingBox();
  const size = target.page().viewportSize();
  return !!box && !!size && box.x >= 0 && box.x + box.width <= size.width + 1;
}

/** Boxes side by side (the same top) should be the same height (docs/style/ux.md): the pairs that aren't, named by
 * `name`. Boxes stacked one above the other are left alone. */
export async function unevenRows(boxes: Locator, name: string): Promise<string[]> {
  const found = await boxes.evaluateAll((els) => {
    const rows = new Map<number, number[]>();
    for (const el of els) {
      const r = el.getBoundingClientRect();
      const top = Math.round(r.top);
      rows.set(top, [...(rows.get(top) ?? []), Math.round(r.height)]);
    }
    return [...rows.values()].filter((h) => h.length > 1 && Math.max(...h) - Math.min(...h) > 1);
  });
  return found.map((heights) => `${name} side by side at different heights (${heights.join(" and ")} px)`);
}

/** Run `check` at each supported width, collecting what it finds as "<width>px: <problem>". After each resize the page
 * gets two frames to settle first: what keeps to its width (a tab strip, the top navigation) folds again on the frame
 * after a resize, and a person sees it settled. */
export async function atEveryWidth(page: Page, check: () => Promise<string[]>): Promise<string[]> {
  const found: string[] = [];
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: HEIGHT });
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    for (const problem of await check()) found.push(`${width}px: ${problem}`);
  }
  return found;
}
