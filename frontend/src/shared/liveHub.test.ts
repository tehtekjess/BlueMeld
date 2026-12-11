// Live updates across tabs: one stream for the browser, held by one tab and shared over a BroadcastChannel.
// Each LiveHub here is one tab; test/tabs.ts fakes the channel and Web Locks, test/setup.ts the stream.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeEventSource } from "../test/setup";
import { FakeBroadcastChannel, shareTabs, unshareTabs } from "../test/tabs";
import { LIVE_CHANNEL } from "./liveElection";
import { LiveHub, type LiveHandler } from "./liveHub";

/** Long enough for any election, the leader's debounce and every message between tabs, and shorter
 * than a reconnect (3 s) or the leader check (5 s). */
const SETTLE_MS = 1000;
const RECONNECT_MS = 3000;
/** Longer than a stream takes to say hello when nothing holds it up (1 s). */
const SLOW_MS = 2000;

let tabs: LiveHub[] = [];
let unsubscribes: (() => void)[] = [];

function tab(): LiveHub {
  const t = new LiveHub();
  tabs.push(t);
  return t;
}

/** `t` follows `topics`; returns the handler. */
function follow(t: LiveHub, topics: string[], fn: LiveHandler = vi.fn()): LiveHandler {
  unsubscribes.push(t.subscribe(topics, fn));
  return fn;
}

const openStreams = () => FakeEventSource.instances.filter((s) => s.readyState !== 2);

/** The one stream open now. */
function stream(): FakeEventSource {
  const open = openStreams();
  if (open.length !== 1) throw new Error(`${open.length} streams are open, not one`);
  return open[0]!;
}

const topicsOf = (s: FakeEventSource) => new URL(s.url, "http://test").searchParams.get("topics")?.split(",");

const settle = () => vi.advanceTimersByTimeAsync(SETTLE_MS);

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  unsubscribes.forEach((off) => off());
  tabs.forEach((t) => t.close());
  unsubscribes = [];
  tabs = [];
  unshareTabs();
  FakeEventSource.instances.length = 0;
  vi.useRealTimers();
});

describe("one stream for every tab (Web Locks)", () => {
  beforeEach(() => {
    shareTabs();
  });

  it("opens one stream, in the first tab to subscribe, for the topics of every tab (regression R3-1: a stream per tab stalled the seventh tab)", async () => {
    follow(tab(), ["inv:1"]);
    follow(tab(), ["ws:1", "inv:1"]);

    await settle();

    expect(topicsOf(stream())).toEqual(["inv:1", "ws:1"]);
  });

  it("reconnects once, with the new union, when tabs change their topics together", async () => {
    follow(tab(), ["inv:1"]);
    await settle();
    const before = FakeEventSource.instances.length;

    follow(tab(), ["inv:2"]);
    follow(tab(), ["inv:3"]);
    await settle();

    expect(FakeEventSource.instances).toHaveLength(before + 1);
    expect(topicsOf(stream())).toEqual(["inv:1", "inv:2", "inv:3"]);
  });

  it("passes each message to the subscribers of its topic in every tab, and to no one else", async () => {
    const [a, b] = [tab(), tab()];
    const onA = follow(a, ["inv:1"]);
    const onB = follow(b, ["inv:1"]);
    const onOther = follow(b, ["ws:9"]);
    await settle();

    stream().emit("message", { topic: "inv:1", type: "card_created" });
    await settle();

    expect(onA).toHaveBeenCalledExactlyOnceWith({ topic: "inv:1", type: "card_created" });
    expect(onB).toHaveBeenCalledExactlyOnceWith({ topic: "inv:1", type: "card_created" });
    expect(onOther).not.toHaveBeenCalled();
  });

  it("ignores what it cannot read from another tab", async () => {
    const onA = follow(tab(), ["inv:1"]);
    await settle();
    const stranger = new FakeBroadcastChannel(LIVE_CHANNEL);

    [null, "nonsense", { kind: "unknown" }, { kind: 3 }].forEach((m) => {
      stranger.postMessage(m);
    });
    await settle();
    stream().emit("message", { topic: "inv:1", type: "card_created" });

    expect(onA).toHaveBeenCalledTimes(1);
  });

  it("shows every tab live once the stream says hello, and offline when it drops", async () => {
    const b = tab();
    follow(tab(), ["inv:1"]);
    follow(b, ["inv:2"]);
    const status = vi.fn();
    b.onStatus(status);
    await settle();

    stream().emit("hello", {});
    await settle();
    expect(status).toHaveBeenLastCalledWith(true);
    stream().onerror?.(new Event("error"));
    await settle();

    expect(status).toHaveBeenLastCalledWith(false);
    expect(b.isConnected()).toBe(false);
  });

  it("tells a tab that joins later that the stream is live", async () => {
    follow(tab(), ["inv:1"]);
    await settle();
    stream().emit("hello", {});
    const late = tab();

    follow(late, ["inv:2"]);
    await settle();

    expect(late.isConnected()).toBe(true);
  });

  it("refetches in every tab once the stream is back after a drop, and not on its first hello", async () => {
    const [a, b] = [tab(), tab()];
    follow(a, ["inv:1"]);
    follow(b, ["inv:2"]);
    const [resyncA, resyncB] = [vi.fn(), vi.fn()];
    a.onResync(resyncA);
    b.onResync(resyncB);
    await settle();
    stream().emit("hello", {});
    await settle();
    expect(resyncA).not.toHaveBeenCalled();

    stream().onerror?.(new Event("error"));
    await vi.advanceTimersByTimeAsync(RECONNECT_MS);
    stream().emit("hello", {});
    await settle();

    expect(resyncA).toHaveBeenCalledTimes(1);
    expect(resyncB).toHaveBeenCalledTimes(1);
  });

  it("refetches in every tab once a stream that was slow to open says hello, for what was published meanwhile", async () => {
    const [a, b] = [tab(), tab()];
    follow(a, ["inv:1"]);
    follow(b, ["inv:2"]);
    const [resyncA, resyncB] = [vi.fn(), vi.fn()];
    a.onResync(resyncA);
    b.onResync(resyncB);
    await settle();

    await vi.advanceTimersByTimeAsync(SLOW_MS); // the request waits for a connection; no message reaches the page
    stream().emit("hello", {});
    await settle();

    expect(resyncA).toHaveBeenCalledTimes(1);
    expect(resyncB).toHaveBeenCalledTimes(1);
  });

  it("refetches once the stream is back after a slow change of topics, and not after a quick one", async () => {
    const t = tab();
    follow(t, ["inv:1"]);
    const resync = vi.fn();
    t.onResync(resync);
    await settle();
    stream().emit("hello", {});

    follow(t, ["inv:2"]);
    await settle();
    stream().emit("hello", {});
    await settle();
    expect(resync).not.toHaveBeenCalled();

    follow(t, ["inv:3"]);
    await settle();
    await vi.advanceTimersByTimeAsync(SLOW_MS);
    stream().emit("hello", {});
    await settle();

    expect(resync).toHaveBeenCalledTimes(1);
  });

  it("leaves a closed tab's topics out of the stream", async () => {
    const b = tab();
    follow(tab(), ["inv:1"]);
    follow(b, ["inv:2"]);
    await settle();

    b.close();
    await settle();

    expect(topicsOf(stream())).toEqual(["inv:1"]);
  });

  it("hands the stream to another tab when the leader closes, and every tab refetches once", async () => {
    const [a, b, c] = [tab(), tab(), tab()];
    follow(a, ["inv:1"]);
    follow(b, ["inv:2"]);
    follow(c, ["ws:1"]);
    const [resyncB, resyncC, statusC] = [vi.fn(), vi.fn(), vi.fn()];
    b.onResync(resyncB);
    c.onResync(resyncC);
    c.onStatus(statusC);
    await settle();
    const first = stream();
    first.emit("hello", {});
    await settle();

    a.close();
    await settle();
    expect(first.readyState).toBe(2);
    expect(topicsOf(stream())).toEqual(["inv:2", "ws:1"]);
    expect(statusC).toHaveBeenLastCalledWith(false);
    stream().emit("hello", {});
    await settle();

    expect(resyncB).toHaveBeenCalledTimes(1);
    expect(resyncC).toHaveBeenCalledTimes(1);
    expect(statusC).toHaveBeenLastCalledWith(true);
  });

  it("never leads in a tab that left while waiting its turn", async () => {
    const locks = shareTabs(); // a lock manager of its own, to look at
    const [a, b] = [tab(), tab()];
    follow(a, ["inv:1"]);
    follow(b, ["inv:2"]);
    await settle();

    b.close();
    a.close();
    await settle();

    expect(openStreams()).toHaveLength(0);
    expect(locks?.isHeld(LIVE_CHANNEL)).toBe(false);
  });
});

describe("signing out", () => {
  beforeEach(() => {
    shareTabs();
  });

  it("ends the stream in every tab, and none reconnects", async () => {
    const [a, b] = [tab(), tab()];
    follow(a, ["inv:1"]);
    follow(b, ["inv:2"]);
    const status = vi.fn();
    a.onStatus(status);
    await settle();
    stream().emit("hello", {});
    await settle();

    b.signOut();
    await settle();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(openStreams()).toHaveLength(0);
    expect(status).toHaveBeenLastCalledWith(false);
  });

  it("ends it from a tab that never subscribed, such as the sign-in page", async () => {
    follow(tab(), ["inv:1"]);
    await settle();

    tab().signOut();
    await settle();

    expect(openStreams()).toHaveLength(0);
  });

  it("starts it again for a tab that loads after signing back in, with that tab's topics only", async () => {
    const [a, b] = [tab(), tab()];
    follow(a, ["inv:1"]);
    follow(b, ["inv:2"]);
    await settle();
    tab().signOut();
    await settle();

    const fresh = tab();
    follow(fresh, ["ws:2"]);
    await settle();
    stream().emit("hello", {});
    await settle();

    expect(topicsOf(stream())).toEqual(["ws:2"]);
    expect([a.isConnected(), b.isConnected(), fresh.isConnected()]).toEqual([false, false, true]);
  });

  it("follows a signed-out tab's topics again once its subscriptions change", async () => {
    const a = tab();
    follow(a, ["inv:1"]);
    await settle();
    a.signOut();
    await settle();

    follow(a, ["inv:2"]);
    await settle();

    expect(topicsOf(stream())).toEqual(["inv:1", "inv:2"]);
  });
});

describe("without Web Locks (a plain-HTTP origin)", () => {
  beforeEach(() => {
    shareTabs({ locks: false });
  });

  it("leads in the first tab once no leader answers, and later tabs share its stream", async () => {
    follow(tab(), ["inv:1"]);
    await settle();
    expect(openStreams()).toHaveLength(1);

    follow(tab(), ["inv:2"]);
    await settle();

    expect(topicsOf(stream())).toEqual(["inv:1", "inv:2"]);
  });

  it("keeps one stream when two tabs claim at once", async () => {
    follow(tab(), ["inv:1"]);
    follow(tab(), ["inv:2"]);

    await settle();

    expect(topicsOf(stream())).toEqual(["inv:1", "inv:2"]);
  });

  it("hands the stream to another tab when the leader closes", async () => {
    const a = tab();
    follow(a, ["inv:1"]);
    await settle();
    follow(tab(), ["inv:2"]);
    await settle();
    const first = stream();

    a.close();
    await settle();

    expect(first.readyState).toBe(2);
    expect(topicsOf(stream())).toEqual(["inv:2"]);
  });

  it("takes over from a leader that stopped answering, as a crashed tab does", async () => {
    const a = tab();
    follow(a, ["inv:1"]);
    await settle();
    follow(tab(), ["inv:2"]);
    await settle();
    // The leader's tab dies: its channel and its stream go with it, and it says nothing.
    FakeBroadcastChannel.all[0]!.dead = true;
    stream().close();

    await vi.advanceTimersByTimeAsync(5000 + 2000 + SETTLE_MS);

    expect(topicsOf(stream())).toEqual(["inv:2"]);
  });
});

describe("one stream per tab", () => {
  it("is what each tab holds without BroadcastChannel (an old browser)", async () => {
    follow(tab(), ["inv:1"]);
    follow(tab(), ["inv:2"]);

    await settle();

    expect(openStreams().map(topicsOf)).toEqual([["inv:1"], ["inv:2"]]);
  });

  it("closes on pagehide, and on a return from the back-forward cache opens again and refetches", async () => {
    const a = tab();
    follow(a, ["inv:1"]);
    const resync = vi.fn();
    a.onResync(resync);
    await settle();
    const first = stream();

    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
    expect(first.readyState).toBe(2);
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    await settle();

    expect(resync).toHaveBeenCalledTimes(1);
    expect(stream()).not.toBe(first);
  });
});
