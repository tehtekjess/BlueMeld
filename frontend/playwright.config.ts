import { defineConfig } from "@playwright/test";
import { ENGINES, SLOWDOWN } from "./e2e/engines";

// Browser end-to-end suite (e2e/). It runs the real app: backend/scripts/e2e_server.py starts
// the API with a fresh demo database and serves the built front end, so build first:
//   npm run e2e          (build, then test)
//   npm run e2e:only     (test the existing build)
const DEFAULT_PORT = 8765;
const PORT = Number(process.env.E2E_PORT || DEFAULT_PORT);
const TEST_TIMEOUT = 90_000;
const EXPECT_TIMEOUT = 10_000;
const python = process.platform === "win32" ? ".venv\\Scripts\\python" : ".venv/bin/python"; // cmd.exe needs backslashes

export default defineConfig({
  testDir: "e2e",
  timeout: TEST_TIMEOUT,
  expect: { timeout: EXPECT_TIMEOUT },
  fullyParallel: false,
  workers: 2,
  retries: 0,
  reporter: [["list"], ["html", { open: "never", outputFolder: "e2e-report" }]],
  outputDir: "e2e-results",
  globalTeardown: "./e2e/a11y-report.ts", // merges the crawl's accessibility findings into e2e-results/a11y-report.md
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    viewport: { width: 1440, height: 900 },
  },
  // Every spec runs in all three engines. check.py runs Chromium in web-e2e and the other two in
  // web-e2e-browsers (the release profile); pick one here with --project=chromium. The slower engines
  // get proportionally longer timeouts (e2e/engines.ts).
  projects: ENGINES.map((name) => ({
    name,
    use: { browserName: name },
    timeout: TEST_TIMEOUT * SLOWDOWN[name],
    expect: { timeout: EXPECT_TIMEOUT * SLOWDOWN[name] },
  })),
  webServer: {
    command: `${python} scripts/e2e_server.py`,
    cwd: "../backend",
    url: `http://127.0.0.1:${PORT}/v1/health`,
    env: { E2E_PORT: String(PORT) },
    reuseExistingServer: !!process.env.E2E_REUSE, // E2E_REUSE=1: test a server you started yourself (scripts/e2e_server.py)
    timeout: 120_000,
    stdout: "pipe",
    stderr: "pipe",
  },
});
