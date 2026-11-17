// Stand-ins for what lets browser tabs share one live-update stream (shared/liveHub.ts): BroadcastChannel
// and Web Locks. Every channel and lock in a test belongs to one origin, as a browser's tabs do; each
// LiveHub a test creates is one tab. Both deliver as a task (a zero-delay timer), so a test with fake
// timers moves them along with `vi.advanceTimersByTimeAsync`.
import { vi } from "vitest";

/** A BroadcastChannel: each message reaches the other open channels of the same name, as a copy. */
export class FakeBroadcastChannel {
  static all: FakeBroadcastChannel[] = [];
  onmessage: ((e: MessageEvent) => void) | null = null;
  closed = false;
  /** Its tab crashed: it sends and receives nothing, and says nothing about it. */
  dead = false;
  constructor(readonly name: string) {
    FakeBroadcastChannel.all.push(this);
  }
  postMessage(data: unknown): void {
    if (this.closed) throw new DOMException("The channel is closed", "InvalidStateError");
    if (this.dead) return;
    const copy: unknown = structuredClone(data);
    for (const c of FakeBroadcastChannel.all) {
      if (c === this || c.name !== this.name) continue;
      setTimeout(() => {
        if (!c.closed && !c.dead) c.onmessage?.(new MessageEvent("message", { data: copy }));
      }, 0);
    }
  }
  close(): void {
    this.closed = true;
  }
}

interface Waiter {
  name: string;
  grant: () => void;
}

/** Web Locks (exclusive only): one holder per name, the others queue in order; a held lock is
 * released when the callback's promise settles, and an aborted request leaves the queue. */
export class FakeLockManager {
  private readonly held = new Set<string>();
  private readonly queue: Waiter[] = [];

  request(name: string, options: { signal?: AbortSignal }, callback: (lock: unknown) => unknown): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const done = (settle: () => void) => {
        this.held.delete(name);
        this.pump();
        settle();
      };
      const waiter: Waiter = {
        name,
        grant: () => {
          Promise.resolve(callback({ name, mode: "exclusive" })).then(
            (v) => done(() => resolve(v)),
            (e: unknown) => done(() => reject(e instanceof Error ? e : new Error(String(e)))),
          );
        },
      };
      options.signal?.addEventListener("abort", () => {
        const i = this.queue.indexOf(waiter);
        if (i < 0) return; // granted already: aborting does nothing
        this.queue.splice(i, 1);
        reject(new DOMException("The request was aborted", "AbortError"));
      });
      this.queue.push(waiter);
      this.pump();
    });
  }

  /** Whether some tab holds the lock now. */
  isHeld(name: string): boolean {
    return this.held.has(name);
  }

  private pump(): void {
    const i = this.queue.findIndex((w) => !this.held.has(w.name));
    const next = this.queue[i];
    if (!next) return;
    this.queue.splice(i, 1);
    this.held.add(next.name);
    setTimeout(next.grant, 0);
  }
}

/** Give the test's "tabs" a BroadcastChannel, and Web Locks unless `locks` is false (an insecure origin). */
export function shareTabs({ locks = true }: { locks?: boolean } = {}): FakeLockManager | null {
  vi.stubGlobal("BroadcastChannel", FakeBroadcastChannel);
  if (!locks) return null;
  const manager = new FakeLockManager();
  Object.defineProperty(navigator, "locks", { value: manager, configurable: true });
  return manager;
}

/** Take the stand-ins away again (the setup's afterEach removes the BroadcastChannel global). */
export function unshareTabs(): void {
  Reflect.deleteProperty(navigator, "locks");
  FakeBroadcastChannel.all.length = 0;
}
