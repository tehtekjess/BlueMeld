// Choosing the tab that holds the live-update stream for every tab of the origin (liveHub.ts).
//
// With Web Locks the browser chooses: the tabs queue for one lock, and when the holder closes (or
// crashes) the next in line gets it. Web Locks exist only in a secure context (HTTPS, or localhost),
// so a plain-HTTP deployment on its own host name has none. There the tabs choose over their
// BroadcastChannel instead: a new tab asks who leads and leads itself when nobody answers, the
// followers check now and then that the leader still answers, and of two leaders the older stays.

/** The Web Lock and BroadcastChannel the tabs share. Rename it when the messages between tabs
 * change, so tabs of an older deployment never share a stream with newer ones. */
export const LIVE_CHANNEL = "bluemeld-live";

/** How long a new tab waits for the leader to answer before it leads itself. */
const ANSWER_MS = 250;
/** How often a follower checks that the leader still answers (it may have crashed). */
const CHECK_MS = 5000;
/** How long that check waits: a busy leader tab answers late, and a needless takeover costs a resync. */
const CHECK_ANSWER_MS = 2000;

/** The channel election's messages. */
export type ElectionMessage =
  { kind: "lead?"; from: string } | { kind: "lead"; from: string; since: number } | { kind: "resign"; from: string };

export const ELECTION_KINDS: ReadonlySet<string> = new Set<ElectionMessage["kind"]>(["lead?", "lead", "resign"]);

/** One tab's part in an election. */
export interface Election {
  /** A message from another tab (only the channel election reads them). */
  receive: (m: ElectionMessage) => void;
  /** This tab is going away: stop leading, or stop waiting to lead. */
  leave: () => void;
}

/** What an election needs from its tab. */
export interface Candidate {
  id: string;
  post: (m: ElectionMessage) => void;
  /** This tab leads from now on. */
  lead: () => void;
  /** Another tab leads after all (two claimed at once): stop leading. */
  stepDown: () => void;
}

/** Lead while holding the `bluemeld-live` Web Lock; the browser hands it on when this tab goes. */
export function lockElection(locks: LockManager, lead: () => void): Election {
  const abort = new AbortController();
  let release: (() => void) | null = null;
  locks
    .request(
      LIVE_CHANNEL,
      { signal: abort.signal },
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
          lead();
        }),
    )
    .catch((e: unknown) => {
      // Aborted: the tab left while waiting its turn, which is how leaving works.
      if (!(e instanceof DOMException && e.name === "AbortError")) console.error("The live-update lock failed", e);
    });
  return {
    receive: () => undefined,
    leave: () => {
      abort.abort();
      release?.();
    },
  };
}

interface Reign {
  id: string;
  since: number;
}

/** Of two tabs that both lead, the one that has led longer (then the smaller id) stays. */
function outranks(a: Reign, b: Reign): boolean {
  return a.since < b.since || (a.since === b.since && a.id < b.id);
}

/** Lead by agreement over the BroadcastChannel, where Web Locks are missing. */
export class ChannelElection implements Election {
  /** Who leads, as far as this tab knows. */
  private leader: Reign | null = null;
  /** Waiting for the leader to answer; when it fires, this tab leads. */
  private waiting: number | null = null;
  private readonly check: number;

  constructor(private readonly tab: Candidate) {
    this.ask(ANSWER_MS);
    this.check = window.setInterval(() => {
      if (!this.leading()) this.ask(CHECK_ANSWER_MS);
    }, CHECK_MS);
  }

  receive(m: ElectionMessage): void {
    if (m.kind === "lead?") {
      if (this.leading()) this.announce();
    } else if (m.kind === "lead") {
      this.heard({ id: m.from, since: m.since });
    } else if (m.from === this.leader?.id) {
      this.leader = null;
      this.ask(ANSWER_MS);
    }
  }

  leave(): void {
    window.clearInterval(this.check);
    this.stopWaiting();
    if (this.leading()) this.tab.post({ kind: "resign", from: this.tab.id });
    this.leader = null;
  }

  private leading(): boolean {
    return this.leader?.id === this.tab.id;
  }

  private announce(): void {
    if (this.leader) this.tab.post({ kind: "lead", from: this.leader.id, since: this.leader.since });
  }

  private stopWaiting(): void {
    if (this.waiting !== null) window.clearTimeout(this.waiting);
    this.waiting = null;
  }

  private ask(wait: number): void {
    if (this.waiting !== null) return;
    this.tab.post({ kind: "lead?", from: this.tab.id });
    this.waiting = window.setTimeout(() => {
      this.waiting = null;
      this.claim();
    }, wait);
  }

  private claim(): void {
    this.leader = { id: this.tab.id, since: Date.now() };
    this.announce();
    this.tab.lead();
  }

  private heard(other: Reign): void {
    this.stopWaiting();
    if (this.leader?.id !== this.tab.id) {
      this.leader = other;
      return;
    }
    if (outranks(this.leader, other)) {
      this.announce(); // stay, and say so: the other tab steps down, and every tab hears who leads last
      return;
    }
    this.leader = other;
    this.tab.stepDown();
  }
}
