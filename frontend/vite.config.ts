import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
import { thirdPartyNotices } from "./tools/thirdPartyNotices";

const BUNDLES = ["app", "intel", "management", "gold", "admin"];
/** Paths the dev server serves as they are: the API, the sources and the packages. */
const PASS_THROUGH_PREFIXES = ["/v1", "/src", "/node_modules"];
/** The bundled packages' notices, beside the pages, so the server serves them as /third-party-licenses.txt. */
const NOTICES_FILE = "third-party-licenses.txt";

/** The page that answers a dev-server path: its bundle's index.html, the sign-in page, or null for the path itself. */
function fallbackPage(path: string): string | null {
  if (path.includes(".") || path.startsWith("/@")) return null; // a file, or one of Vite's modules
  const first = path.split("/")[1] ?? "";
  if (BUNDLES.includes(first)) return `/${first}/index.html`;
  if (path === "/" || PASS_THROUGH_PREFIXES.some((prefix) => path.startsWith(prefix))) return null;
  return "/index.html";
}

// Deep links like /intel/queue/123 are served by that bundle's index.html in dev, as the
// backend does in production.
function bundleFallback(): Plugin {
  return {
    name: "bluemeld-bundle-fallback",
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        const [path = ""] = (req.url ?? "/").split("?");
        const page = fallbackPage(path);
        if (page) req.url = page;
        next();
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), bundleFallback(), thirdPartyNotices({ file: NOTICES_FILE })],
  resolve: { alias: { "@shared": resolve(__dirname, "src/shared") } },
  server: {
    port: 5173,
    proxy: { "/v1": { target: "http://127.0.0.1:8000", changeOrigin: false } },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: false,
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      input: {
        login: resolve(__dirname, "index.html"),
        app: resolve(__dirname, "app/index.html"),
        intel: resolve(__dirname, "intel/index.html"),
        management: resolve(__dirname, "management/index.html"),
        gold: resolve(__dirname, "gold/index.html"),
        admin: resolve(__dirname, "admin/index.html"),
      },
    },
  },
});
