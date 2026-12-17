// A server with no organization, for the first-run setup's spec (setup.spec.ts): backend/scripts/e2e_server.py with
// E2E_EMPTY=1, on a port of the engine's own (ports.ts), started for one test and stopped after it. A server can be set
// up only once, so the demo server Playwright starts for the other specs can't serve this one. The setup's address is
// read from the line the server writes to standard error at start, as an operator reads it in `docker compose logs app`.
import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import type { Engine } from "./engines";
import { emptyServerPort } from "./ports";

const BACKEND = path.join(import.meta.dirname, "../../backend");
const PYTHON =
  process.platform === "win32"
    ? path.join(BACKEND, ".venv", "Scripts", "python.exe")
    : path.join(BACKEND, ".venv", "bin", "python");
/** The line the server writes at start while it has no organization (backend/bluemeld/firstrun/start.py). */
const SETUP_LINE = /Setup is open until \d\d:\d\d UTC at (\S+): whoever opens it first sets BlueMeld up/;
/** Migrating and seeding a new database takes seconds; this long is a hang. */
const START_MS = 120_000;
/** How often to ask whether the server answers yet, once it has written its setup line. */
const HEALTH_POLL_MS = 250;

export interface EmptyServer {
  baseURL: string;
  /** The setup's address, as the log gives it. */
  address: string;
  stop: () => Promise<void>;
}

/** The setup's address from the server's standard error, once the setup's line shows. The stream is read to the end,
 * so the server never waits on a full pipe. */
function setupLine(child: ChildProcess): Promise<string> {
  return new Promise((resolve, reject) => {
    let seen = "";
    const timer = setTimeout(() => reject(new Error(`No setup line after ${START_MS / 1000} s:\n${seen}`)), START_MS);
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      seen += chunk;
      const [, address] = SETUP_LINE.exec(seen) ?? [];
      if (address === undefined) return;
      clearTimeout(timer);
      resolve(address);
    });
    child.on("exit", (status) => {
      clearTimeout(timer);
      reject(new Error(`The empty server ended (${String(status)}) before it opened the setup:\n${seen}`));
    });
  });
}

/** Wait until the server answers its health check. */
async function answering(baseURL: string): Promise<void> {
  const until = Date.now() + START_MS;
  while (Date.now() < until) {
    const ok = await fetch(`${baseURL}/v1/health`).then(
      (r) => r.ok,
      () => false, // not listening yet
    );
    if (ok) return;
    await new Promise((done) => setTimeout(done, HEALTH_POLL_MS));
  }
  throw new Error(`${baseURL} did not answer within ${START_MS / 1000} s`);
}

/** Start a fresh server with no organization for `engine`, and wait until it has opened the setup and answers. */
export function startEmptyServer(engine: Engine): Promise<EmptyServer> {
  return startEmptyServerOn(emptyServerPort(engine));
}

/** The same, on a port the caller keeps for itself. */
export async function startEmptyServerOn(port: number): Promise<EmptyServer> {
  const child = spawn(PYTHON, ["scripts/e2e_server.py"], {
    cwd: BACKEND,
    env: { ...process.env, E2E_PORT: String(port), E2E_EMPTY: "1" },
    stdio: ["ignore", "ignore", "pipe"],
  });
  const stop = async (): Promise<void> => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const ended = new Promise((done) => child.once("exit", done));
    child.kill();
    await ended;
  };
  try {
    const address = await setupLine(child);
    const baseURL = `http://127.0.0.1:${port}`;
    await answering(baseURL);
    return { baseURL, address, stop };
  } catch (e) {
    await stop();
    throw e;
  }
}
