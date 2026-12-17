import { defineConfig } from "@playwright/test";

// The click-through with a person (e2e/click-through/person.run.ts): it waits for their answers, so it has no time
// limit, and it starts a server of its own. It never runs in the pipeline:
//   npm run click-through
export default defineConfig({
  testDir: "e2e/click-through",
  testMatch: "person.run.ts",
  timeout: 0,
  workers: 1,
  retries: 0,
  reporter: "list",
  outputDir: "click-through-results/playwright",
});
