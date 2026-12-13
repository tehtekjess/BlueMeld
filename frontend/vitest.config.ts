import { defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config";

// Unit and component tests run in jsdom with Testing Library (docs/style/testing.md):
//   unit       src/**/*.test.ts    one module's logic: no rendering, no API (and tools/, the build's plugins)
//   component  src/**/*.test.tsx   a screen rendered with a mocked API
// Run one kind with `vitest run --project unit`. The browser end-to-end suite lives in e2e/
// and runs with Playwright, not here.
const COVERAGE_THRESHOLDS = { lines: 80, statements: 80, functions: 80, branches: 75 };

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      environment: "jsdom",
      setupFiles: ["src/test/setup.ts"],
      restoreMocks: true,
      // Vitest's default is a worker per logical CPU but one, each with its own jsdom: 23 on a 24-thread
      // machine, using 6.5 GB for the component tests. Half the logical CPUs (about one per core) is
      // faster and uses 4 GB.
      maxWorkers: "50%",
      // Stylesheets load as empty strings, except one imported as text with `?raw` (the contrast test reads
      // the theme's tokens from base.css that way).
      css: { include: [/\.css\?raw$/] },
      projects: [
        { extends: true, test: { name: "unit", include: ["src/**/*.test.ts", "tools/**/*.test.ts"] } },
        { extends: true, test: { name: "component", include: ["src/**/*.test.tsx"] } },
      ],
      coverage: {
        provider: "v8",
        include: ["src/**/*.{ts,tsx}", "tools/**/*.ts"],
        // Test code is not measured: the tests, the shared harness, and each area's `*TestKit` helpers.
        exclude: [
          "src/**/*.test.{ts,tsx}",
          "tools/**/*.test.ts",
          "src/**/*TestKit.{ts,tsx}",
          "src/test/**",
          "src/**/main.tsx",
          "src/**/*.d.ts",
        ],
        reporter: ["text-summary", "json-summary", "html"],
        reportsDirectory: "coverage",
        thresholds: COVERAGE_THRESHOLDS,
      },
    },
  }),
);
