// The ports the end-to-end servers listen on (backend/scripts/e2e_server.py): the demo server Playwright starts, and
// after it one port per engine for the empty servers the setup's spec starts for itself (emptyServer.ts).
import { ENGINES, type Engine } from "./engines";

const DEFAULT_PORT = 8765;

/** The demo server's port: E2E_PORT, or 8765. */
export const E2E_PORT = Number(process.env.E2E_PORT || DEFAULT_PORT);

/** The port of the empty server for `engine`, just after the demo server's, so engines running at once never share
 * one. */
export function emptyServerPort(engine: Engine): number {
  return E2E_PORT + 1 + ENGINES.indexOf(engine);
}

/** The port of the click-through's server for `engine` (click-through/), after the empty servers' ports. */
export function clickThroughPort(engine: Engine): number {
  return E2E_PORT + 1 + ENGINES.length + ENGINES.indexOf(engine);
}
