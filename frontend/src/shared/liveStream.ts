// One server-sent event stream for a set of topics, reconnecting with backoff when it drops.
// liveHub.ts decides which tab holds it and for which topics.

/** How long to wait before the first reconnect after the stream drops; each failed try doubles it. */
const RECONNECT_DELAY_MS = 3000;
/** The longest wait between reconnects (a server down for a while, or a session that ended). */
const MAX_RECONNECT_DELAY_MS = 30_000;
/** Each failed reconnect multiplies the wait by this. */
const BACKOFF_FACTOR = 2;
/** A stream that takes longer than this to say hello may have missed a message: what the page shows
 * was loaded when it was opened, and the server sends only what is published once it answers. */
const SLOW_HELLO_MS = 1000;

/** What the stream reports to its holder. */
export interface StreamEvents {
  /** Whether it is delivering: `true` on each hello, `false` when it drops or follows nothing. */
  status: (ok: boolean) => void;
  /** It is back after a drop, or was slow to open: what was published meanwhile never arrives, so views refetch. */
  resync: () => void;
  /** A message's raw data. */
  message: (data: string) => void;
}

/** The topics as the stream's URL carries them: each once, sorted, comma-separated. */
export function topicsKey(topics: Iterable<string>): string {
  return [...new Set(topics)].sort().join(",");
}

/** An `EventSource` on `/v1/stream` for a set of topics. The server ends a stream on purpose too
 * (a queue overflow, a session that ended, a topic no longer allowed); every end is a drop. */
export class LiveStream {
  private es: EventSource | null = null;
  private key = "";
  /** The stream dropped since it last said hello, or is slow to say it: messages published meanwhile were lost. */
  private missed = false;
  private delay = RECONNECT_DELAY_MS;
  private timer: number | null = null;
  /** When the stream was last opened (`performance.now()`). */
  private openedAt = 0;

  constructor(private readonly on: StreamEvents) {}

  /** Follow exactly these topics: reconnects when the set changes, closes when it is empty. */
  follow(topics: Iterable<string>): void {
    const key = topicsKey(topics);
    if (key === this.key && (this.es || this.timer !== null)) return; // the same set, open or reconnecting
    this.key = key;
    if (key) {
      this.open();
      return;
    }
    this.close();
    this.missed = false; // nothing listens now: whoever subscribes next loads afresh
    this.delay = RECONNECT_DELAY_MS;
    this.on.status(false);
  }

  /** Ask for a resync on the next hello: messages may have been lost (another tab's stream ended). */
  markMissed(): void {
    this.missed = true;
  }

  /** Close it, and cancel any reconnect. */
  close(): void {
    this.stopTimer();
    this.es?.close();
    this.es = null;
  }

  private stopTimer(): void {
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = null;
  }

  private open(): void {
    this.close();
    const src = new EventSource(`/v1/stream?topics=${encodeURIComponent(this.key)}`, { withCredentials: true });
    this.es = src;
    this.openedAt = performance.now();
    src.addEventListener("hello", () => {
      this.delay = RECONNECT_DELAY_MS;
      if (performance.now() - this.openedAt > SLOW_HELLO_MS) this.missed = true;
      this.on.status(true);
      if (!this.missed) return;
      this.missed = false;
      this.on.resync();
    });
    src.onmessage = (ev: MessageEvent<string>) => {
      this.on.message(ev.data);
    };
    src.onerror = () => {
      src.close(); // reconnect on our own schedule, not the browser's
      if (this.es !== src) return;
      this.es = null;
      this.missed = true;
      this.on.status(false);
      this.timer = window.setTimeout(() => {
        this.open();
      }, this.delay);
      this.delay = Math.min(this.delay * BACKOFF_FACTOR, MAX_RECONNECT_DELAY_MS);
    };
  }
}
