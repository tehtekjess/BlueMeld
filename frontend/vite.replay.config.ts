import { defineConfig } from "vite";
import { resolve } from "node:path";

// The standalone replay player: one self-contained IIFE the backend inlines into exported
// HTML replays (no network access, no framework).
export default defineConfig({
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
