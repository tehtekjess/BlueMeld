// The click-through with a person (DEV.md, "The click-through"): `npm run click-through`. It opens the control window at
// the right of the screen and BlueMeld's windows in the rest of it, on a throwaway server. It waits for answers, so it
// never runs in the pipeline; auto.spec.ts and control.spec.ts do.
// The callback passed to page.evaluate runs in the browser, so it needs the DOM types.
/// <reference lib="dom" />
import { chromium, test, type Page } from "@playwright/test";
import { startEmptyServerOn } from "../emptyServer";
import { clickThroughPort } from "../ports";
import { Control } from "./control";
import { HALCYON } from "./halcyon/story";
import { place, type Bounds } from "./people";
import { Record } from "./record";
import { clickThrough } from "./run";

/** Where the answers are kept between runs: a folder no other Playwright run clears. */
const RESULTS = "click-through-results";
/** As narrow as Chromium makes a window on Windows. */
const CONTROL_WIDTH = 520;
/** Slows each of Playwright's actions, so a person can follow them. */
const SLOW_MO_MS = 60;

/** The screen without the taskbar, as the control window's page sees it. */
function screenOf(page: Page): Promise<Bounds> {
  return page.evaluate(() => ({ left: 0, top: 0, width: window.screen.availWidth, height: window.screen.availHeight }));
}

test("the click-through", async () => {
  test.setTimeout(0); // it waits for a person
  const server = await startEmptyServerOn(clickThroughPort("chromium"));
  const controls = await chromium.launch({ headless: false });
  const browser = await chromium.launch({ headless: false, slowMo: SLOW_MO_MS });
  try {
    const page = await (await controls.newContext({ viewport: null })).newPage();
    const screen = await screenOf(page);
    const width = screen.width - CONTROL_WIDTH;
    await place(page, { ...screen, left: width, width: CONTROL_WIDTH });
    const control = await Control.open(page);
    const record = new Record(`${RESULTS}/${HALCYON.id}`, HALCYON);
    await clickThrough({
      story: HALCYON,
      baseURL: server.baseURL,
      control,
      record,
      browser,
      bounds: { ...screen, width },
    });
  } finally {
    await Promise.all([controls.close(), browser.close()]);
    await server.stop();
  }
});
