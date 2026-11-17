import { defineConfig } from "@playwright/test";

// The coach tour (e2e/tour/): a guided walk through the coach in a browser someone watches, against a running stack
// (TOUR_BASE, default the review stack on http://localhost:9023). It waits for clicks, so it has no time limit and
// never runs in the pipeline:
//   npm run tour:coach
export default defineConfig({
  testDir: "e2e/tour",
  testMatch: "**/*.tour.ts",
  timeout: 0,
  workers: 1,
  retries: 0,
  reporter: "list",
  outputDir: "tour-results/playwright",
  use: {
    baseURL: process.env.TOUR_BASE ?? "http://localhost:9023",
    headless: !!process.env.TOUR_HEADLESS, // TOUR_HEADLESS with TOUR_AUTO checks that the tour runs
    viewport: { width: 1440, height: 900 },
    browserName: "chromium",
  },
});
