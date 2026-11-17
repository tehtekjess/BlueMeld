// Live updates in one tab: its hooks' subscriptions, and the one stream all the tabs of the origin share.
//
// Browsers open at most six HTTP/1.1 connections to a host, and a stream holds one for as long as
// the page is open, so a stream per tab stalls every request once six tabs are open. Instead one
// tab, the leader (liveElection.ts), holds a stream for the union of every tab's topics and passes
// each message, its status and its resyncs to the others over a BroadcastChannel; each tab hands
// a message only to its own subscribers for that topic. Without BroadcastChannel each tab holds its
// own stream ("solo").
import { ChannelElection, ELECTION_KINDS, LIVE_CHANNEL, lockElection } from "./liveElection";
import type { Election, ElectionMessage } from "./liveElection";
import { LiveStream } from "./liveStream";
import type { BoardPresence } from "./types";

/** A message on the stream: what changed (`type`) on which `topic`, with the event's own fields. */
export interface LiveMessage {
  topic: string;
  type: string;
  /** Who made the change, on position saves (`chart`, `chart_positions`, `map_positions`). */
  by?: string;
  /** Who is on the board, on `presence` messages. */
  people?: BoardPresence[];
  [k: string]: unknown;
}
export type LiveHandler = (m: LiveMessage) => void;

/** The leader applies other tabs' topic changes together, this long after the first. */
const FOLLOW_DEBOUNCE_MS = 100;
/** A new leader waits this long for every tab's topics before it connects (a busy tab answers late). */
const TAKEOVER_WAIT_MS = 300;
/** Random bits in a tab's id. */
const TAB_ID_WORDS = 2;
const RADIX = 36;

/** What tabs tell each other besides the election's messages. */
type TabMessage =
  /** A tab's topics now (none: it follows nothing), and whether it has seen a stream deliver. To the leader. */
  | { kind: "topics"; from: string; topics: string[]; saw: boolean }
  /** A tab is going away. To the leader. */
  | { kind: "bye"; from: string }
  /** A new leader asks every tab for its topics. */
  | { kind: "who" }
  /** The leader passes on a message from the stream (its raw data). */
  | { kind: "message"; data: string }
  /** Whether the leader's stream is delivering. */
  | { kind: "status"; ok: boolean }
  /** The leader's stream is back after a drop or a handover: refetch. */
  | { kind: "resync" }
  /** A tab signed out: the session is gone, so the stream ends in every tab. */
  | { kind: "signout" };
type Envelope = TabMessage | ElectionMessage;

const TAB_KINDS: ReadonlySet<string> = new Set<TabMessage["kind"]>([
  "topics",
  "bye",
  "who",
  "message",
  "status",
  "resync",
  "signout",
]);

function isEnvelope(data: unknown): data is Envelope {
  if (typeof data !== "object" || data === null || !("kind" in data) || typeof data.kind !== "string") return false;
  return TAB_KINDS.has(data.kind) || ELECTION_KINDS.has(data.kind);
}

function isElectionMessage(m: Envelope): m is ElectionMessage {
  return ELECTION_KINDS.has(m.kind);
}

/** The message an event carries, or null when it is malformed. */
function parseMessage(data: string): LiveMessage | null {
  try {
    const m: unknown = JSON.parse(data);
    return typeof m === "object" && m !== null && "topic" in m ? (m as LiveMessage) : null;
  } catch {
    return null;
  }
}

function newTabId(): string {
  return Array.from(crypto.getRandomValues(new Uint32Array(TAB_ID_WORDS)), (n) => n.toString(RADIX)).join("");
}

function hasBroadcastChannel(): boolean {
  return "BroadcastChannel" in globalThis;
}

/** Web Locks, which exist only in a secure context. */
function webLocks(): LockManager | undefined {
  return (navigator as Partial<Pick<Navigator, "locks">>).locks;
}

interface Subscription {
  topics: readonly string[];
  fn: LiveHandler;
}

type Mode = "idle" | "solo" | "follower" | "leader";

/** One tab's live updates. */
export class LiveHub {
  private readonly id = newTabId();
  private readonly subs = new Map<number, Subscription>();
  private nextSub = 1;
  private readonly statusListeners = new Set<(ok: boolean) => void>();
  private readonly resyncListeners = new Set<() => void>();
  private connected = false;
  private mode: Mode = "idle";
  private stream: LiveStream | null = null;
  private channel: BroadcastChannel | null = null;
  private election: Election | null = null;
  /** Leader: the topics of each other tab. */
  private readonly remote = new Map<string, readonly string[]>();
  private followTimer: number | null = null;
  private syncQueued = false;
  /** This tab has seen another tab's stream deliver: taking it over loses what is published in between. */
  private sawStream = false;
  /** Leader: its stream has not said hello since it took over. */
  private takingOver = false;
  /** Signed out: this tab's topics stay out of the stream until its subscriptions change (a page that
   * loads afresh, or one used again after signing back in), and it ignores the leader's status. */
  private quiet = false;
  private pageListeners = false;

  /** Follow `topics`; `fn` gets each message on them. Returns the unsubscribe. */
  subscribe(topics: readonly string[], fn: LiveHandler): () => void {
    const id = this.nextSub++;
    this.subs.set(id, { topics, fn });
    this.subsChanged();
    return () => {
      this.subs.delete(id);
      this.subsChanged();
    };
  }

  /** Call `fn` with whether live updates are flowing, now and on every change; returns the unsubscribe. */
  onStatus(fn: (ok: boolean) => void): () => void {
    this.statusListeners.add(fn);
    fn(this.shown(this.connected));
    return () => {
      this.statusListeners.delete(fn);
    };
  }

  /** Call `fn` when the stream is back after a drop (it replays nothing it missed); returns the unsubscribe. */
  onResync(fn: () => void): () => void {
    this.resyncListeners.add(fn);
    return () => {
      this.resyncListeners.delete(fn);
    };
  }

  /** Whether the stream (this tab's, or the leader's) is delivering. */
  isConnected(): boolean {
    return this.connected;
  }

  /** The session ended: end the stream in every tab, including one that never subscribed. */
  signOut(): void {
    const channel = this.channel ?? (hasBroadcastChannel() ? new BroadcastChannel(LIVE_CHANNEL) : null);
    channel?.postMessage({ kind: "signout" } satisfies TabMessage);
    if (channel !== this.channel) channel?.close();
    this.endSession();
  }

  /** The tab is going away (`pagehide`): hand the stream to another tab, or leave the others'. */
  close(): void {
    if (this.mode === "idle") return;
    this.stopFollowTimer();
    if (this.mode === "leader") this.post({ kind: "status", ok: false });
    if (this.mode === "follower") this.post({ kind: "bye", from: this.id });
    this.election?.leave();
    this.election = null;
    this.stream?.close();
    this.stream = null;
    this.channel?.close();
    this.channel = null;
    this.remote.clear();
    this.mode = "idle";
    this.sawStream = false; // a page back from the back-forward cache refetches anyway (pageshow)
    this.setConnected(false);
  }

  // ---- this tab ------------------------------------------------------------------------------

  private shown(ok: boolean): boolean {
    return ok || this.subs.size === 0; // nothing subscribed: nothing to warn about
  }

  private setConnected(ok: boolean): void {
    this.connected = ok;
    const shown = this.shown(ok);
    this.statusListeners.forEach((l) => {
      l(shown);
    });
  }

  private runResync(): void {
    this.resyncListeners.forEach((l) => {
      l();
    });
  }

  private localTopics(): string[] {
    if (this.quiet) return [];
    return [...new Set([...this.subs.values()].flatMap((s) => s.topics))];
  }

  private dispatch(data: string): void {
    // A malformed message is dropped: the next one, or the fallback poll, catches up.
    const m = parseMessage(data);
    if (!m) return;
    for (const s of this.subs.values()) {
      if (!s.topics.includes(m.topic)) continue;
      try {
        s.fn(m);
      } catch (e) {
        // one listener's failure must not keep the message from the others
        console.error("A live-update listener failed", e);
      }
    }
  }

  private endSession(): void {
    this.quiet = true;
    this.remote.clear();
    this.stopFollowTimer();
    if (this.mode === "leader" || this.mode === "solo") this.stream?.follow([]);
    this.setConnected(false);
  }

  private subsChanged(): void {
    this.quiet = false;
    this.queueSync();
  }

  private queueSync(): void {
    if (this.syncQueued) return;
    this.syncQueued = true;
    queueMicrotask(() => {
      this.syncQueued = false;
      this.sync();
    });
  }

  /** Bring the stream (solo), the leader's union (leader) or the leader's view of us (follower) up to date. */
  private sync(): void {
    if (this.mode === "idle" && this.subs.size > 0) this.start();
    if (this.mode === "solo") this.followSolo();
    else if (this.mode === "follower") this.announce();
    else if (this.mode === "leader") this.scheduleFollow();
  }

  private start(): void {
    this.listenToPage();
    if (!hasBroadcastChannel()) {
      this.mode = "solo";
      this.stream = this.newStream();
      return;
    }
    const channel = new BroadcastChannel(LIVE_CHANNEL);
    channel.onmessage = (e: MessageEvent<unknown>) => {
      if (isEnvelope(e.data)) this.receive(e.data);
    };
    this.channel = channel;
    this.mode = "follower";
    const locks = webLocks();
    this.election = locks
      ? lockElection(locks, () => {
          this.lead();
        })
      : new ChannelElection({
          id: this.id,
          post: (m) => {
            this.post(m);
          },
          lead: () => {
            this.lead();
          },
          stepDown: () => {
            this.stepDown();
          },
        });
  }

  /** Leave on `pagehide`; come back on a `pageshow` from the back-forward cache, and refetch what was missed. */
  private listenToPage(): void {
    if (this.pageListeners) return;
    this.pageListeners = true;
    window.addEventListener("pagehide", () => {
      this.close();
    });
    window.addEventListener("pageshow", (e) => {
      if (!e.persisted) return;
      this.runResync();
      this.queueSync();
    });
  }

  private followSolo(): void {
    this.stream?.follow(this.localTopics());
    if (this.subs.size > 0) return;
    this.stream = null;
    this.mode = "idle";
  }

  private newStream(): LiveStream {
    return new LiveStream({
      status: (ok) => {
        this.streamStatus(ok);
      },
      resync: () => {
        this.runResync();
        this.post({ kind: "resync" });
      },
      message: (data) => {
        this.dispatch(data);
        this.post({ kind: "message", data });
      },
    });
  }

  private streamStatus(ok: boolean): void {
    if (ok) {
      this.takingOver = false;
      this.sawStream = true;
    }
    this.setConnected(ok && !this.quiet); // signed out, its own topics are not in the stream
    this.post({ kind: "status", ok });
  }

  // ---- between tabs --------------------------------------------------------------------------

  /** Tell the other tabs (nothing to tell in solo or idle). */
  private post(m: Envelope): void {
    if (this.mode === "solo" || this.mode === "idle") return;
    this.channel?.postMessage(m);
  }

  private announce(): void {
    if (!this.quiet) this.post({ kind: "topics", from: this.id, topics: this.localTopics(), saw: this.sawStream });
  }

  private receive(m: Envelope): void {
    if (isElectionMessage(m)) this.election?.receive(m);
    else if (m.kind === "signout") this.endSession();
    else if (this.mode === "leader") this.receiveAsLeader(m);
    else this.receiveAsFollower(m);
  }

  private receiveAsLeader(m: TabMessage): void {
    if (m.kind === "topics") {
      if (m.topics.length > 0) this.remote.set(m.from, m.topics);
      else this.remote.delete(m.from);
      // A tab that followed the last leader's stream missed what was published during the handover.
      if (this.takingOver && m.saw) this.stream?.markMissed();
      this.post({ kind: "status", ok: this.connected }); // a new tab learns the status at once
      this.scheduleFollow();
    } else if (m.kind === "bye") {
      this.remote.delete(m.from);
      this.scheduleFollow();
    }
  }

  private receiveAsFollower(m: TabMessage): void {
    switch (m.kind) {
      case "who":
        this.announce();
        break;
      case "message":
        this.dispatch(m.data);
        break;
      case "status":
        if (m.ok) this.sawStream = true;
        if (!this.quiet) this.setConnected(m.ok); // signed out: its topics are not in the stream
        break;
      case "resync":
        this.runResync();
        break;
      case "topics":
      case "bye":
      case "signout":
        break; // another follower's topics and bye are for the leader; receive() handles signout
    }
  }

  // ---- leading -------------------------------------------------------------------------------

  private lead(): void {
    if (this.mode !== "follower") return; // left meanwhile
    this.mode = "leader";
    this.remote.clear();
    this.stream = this.newStream();
    this.takingOver = true;
    if (this.sawStream) this.stream.markMissed();
    this.setConnected(false);
    this.post({ kind: "status", ok: false });
    this.post({ kind: "who" });
    this.scheduleFollow(TAKEOVER_WAIT_MS);
  }

  private stepDown(): void {
    if (this.mode !== "leader") return;
    this.stopFollowTimer();
    this.stream?.close();
    this.stream = null;
    this.remote.clear();
    this.mode = "follower";
    this.announce();
  }

  private scheduleFollow(wait = FOLLOW_DEBOUNCE_MS): void {
    if (this.followTimer !== null) return;
    this.followTimer = window.setTimeout(() => {
      this.followTimer = null;
      this.stream?.follow(this.union());
    }, wait);
  }

  private stopFollowTimer(): void {
    if (this.followTimer !== null) window.clearTimeout(this.followTimer);
    this.followTimer = null;
  }

  private union(): Set<string> {
    const all = new Set(this.localTopics());
    for (const topics of this.remote.values()) topics.forEach((t) => all.add(t));
    return all;
  }
}
