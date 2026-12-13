import { defineConfig } from "vite";
import { resolve } from "node:path";
import { thirdPartyNotices } from "./tools/thirdPartyNotices";

// The standalone replay player: one self-contained IIFE the backend inlines into exported
// HTML replays (no network access, no framework). The notices of the packages it bundles go at the top of the
// script, so they travel with every exported replay.
export default defineConfig({
  plugins: [thirdPartyNotices("banner")],
  resolve: { alias: { "@shared": resolve(__dirname, "src/shared") } },
  build: {
    outDir: resolve(__dirname, "../backend/bluemeld/static/replay"),
    emptyOutDir: true,
    lib: {
      entry: resolve(__dirname, "src/replay-standalone/main.ts"),
      name: "BlueMeldReplay",
      formats: ["iife"],
      fileName: () => "bluemeld-replay.js",
    },
    cssCodeSplit: false,
    minify: true,
  },
});
