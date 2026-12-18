import { afterEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { useQuery } from "@tanstack/react-query";
import { FakeEventSource } from "../test/setup";
import { mockApi, renderPage } from "../test/render";
import { shareTabs, unshareTabs } from "../test/tabs";
import board from "../test/fixtures/api/investigation.json";
import { api } from "./api";
import { endLiveSession, onLiveStatus, useLive, useLiveInvalidate, type LiveMessage } from "./live";
import { LiveHub } from "./liveHub";

const investigationId = board.investigation.id;
const boardTopic = `investigation:${investigationId}`;
const wsTopic = `workspace:${board.investigation.workspace_id}`;

/** The stream the page has open now (the last one created and not closed). */
function stream(): FakeEventSource {
  const open = FakeEventSource.instances.filter((s) => s.readyState !== 2);
  const last = open.at(-1);
  if (!last) throw new Error("No stream is open");
  return last;
}

const openStreams = () => FakeEventSource.instances.filter((s) => s.readyState !== 2);

/** What these tests fake: the timers, and the clock that times how long a stream takes to say hello. */
const FAKED = ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance"] as const;

/** Let the hooks connect (they connect once, after the current render). */
const settle = () => act(() => Promise.resolve());

function Listener({
  topics,
  onMessage,
}: {
  topics: (string | null | undefined)[];
  onMessage: (m: LiveMessage) => void;
}) {
  useLive(topics, onMessage);
  return null;
}

afterEach(() => {
  // The page leaves, so the next test's hooks start afresh (and alone, unless it shares tabs again).
  window.dispatchEvent(new PageTransitionEvent("pagehide"));
  unshareTabs();
  FakeEventSource.instances.length = 0;
  vi.useRealTimers();
});

describe("useLive", () => {
  it("opens one stream, with credentials, for every topic the page listens to", async () => {
    render(
      <>
        <Listener topics={[wsTopic]} onMessage={vi.fn()} />
        <Listener topics={[boardTopic, wsTopic]} onMessage={vi.fn()} />
      </>,
    );
    await settle();

    expect(openStreams()).toHaveLength(1);
    expect(stream().url).toBe(`/v1/stream?topics=${encodeURIComponent([boardTopic, wsTopic].sort().join(","))}`);
  });

  it("delivers a message only to the hooks that listen to its topic", async () => {
    const onBoard = vi.fn();
    const onWorkspace = vi.fn();
    render(
      <>
        <Listener topics={[boardTopic]} onMessage={onBoard} />
        <Listener topics={[wsTopic]} onMessage={onWorkspace} />
      </>,
    );
    await settle();

    stream().emit("message", { topic: boardTopic, type: "card_created" });

    expect(onBoard).toHaveBeenCalledWith({ topic: boardTopic, type: "card_created" });
    expect(onWorkspace).not.toHaveBeenCalled();
  });

  it("drops a malformed message and still delivers the next one", async () => {
    const onMessage = vi.fn();
    render(<Listener topics={[boardTopic]} onMessage={onMessage} />);
    await settle();
    const source = stream();

    source.onmessage?.(new MessageEvent("message", { data: "{not json" }));
    source.emit("message", { topic: boardTopic, type: "card_updated" });

    expect(onMessage).toHaveBeenCalledTimes(1);
  });

  it("delivers a message to every listener even when one of them throws, and reports the error (regression KD-43)", async () => {
    const failure = new Error("handler failed");
    const report = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const after = vi.fn();
    render(
      <>
        <Listener
          topics={[boardTopic]}
          onMessage={() => {
            throw failure;
          }}
        />
        <Listener topics={[boardTopic]} onMessage={after} />
      </>,
    );
    await settle();

    stream().emit("message", { topic: boardTopic, type: "card_created" });

    expect(after).toHaveBeenCalled();
    expect(report).toHaveBeenCalledWith(expect.any(String), failure);
  });

  it("calls the latest handler after a re-render", async () => {
    const first = vi.fn();
    const second = vi.fn();
    const view = render(<Listener topics={[boardTopic]} onMessage={first} />);
    await settle();

    view.rerender(<Listener topics={[boardTopic]} onMessage={second} />);
    await settle();
    stream().emit("message", { topic: boardTopic, type: "card_created" });

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
    expect(FakeEventSource.instances).toHaveLength(1); // the same topics: no reconnect
  });

  it("reconnects with the remaining topics when a hook unmounts", async () => {
    const view = render(
      <>
        <Listener topics={[wsTopic]} onMessage={vi.fn()} />
        <Listener topics={[boardTopic]} onMessage={vi.fn()} key="board" />
      </>,
    );
    await settle();
    const before = stream();

    view.rerender(<Listener topics={[wsTopic]} onMessage={vi.fn()} />);
    await settle();

    expect(before.readyState).toBe(2);
    expect(stream().url).toBe(`/v1/stream?topics=${encodeURIComponent(wsTopic)}`);
  });

  it("closes the stream when nothing listens any more", async () => {
    const view = render(<Listener topics={[boardTopic]} onMessage={vi.fn()} />);
    await settle();

    view.unmount();
    await settle();

    expect(openStreams()).toHaveLength(0);
  });

  it.each([
    ["no topics", []],
    ["only missing topics", [null, undefined, ""]],
  ])("opens no stream for %s", async (_case, topics) => {
    render(<Listener topics={topics} onMessage={vi.fn()} />);
    await settle();

    expect(FakeEventSource.instances).toHaveLength(0);
  });

  it("reconnects three seconds after the stream drops", async () => {
    vi.useFakeTimers();
    render(<Listener topics={[boardTopic]} onMessage={vi.fn()} />);
    await settle();
    const dropped = stream();

    act(() => dropped.onerror?.(new Event("error")));
    expect(openStreams()).toHaveLength(0);
    act(() => {
      vi.advanceTimersByTime(2999);
    });
    expect(openStreams()).toHaveLength(0);
    act(() => {
      vi.advanceTimersByTime(1);
    });

    expect(stream()).not.toBe(dropped);
    expect(stream().url).toBe(dropped.url);
  });

  it("waits twice as long after each failed reconnect, up to 30 seconds, and 3 seconds again once back", async () => {
    vi.useFakeTimers();
    render(<Listener topics={[boardTopic]} onMessage={vi.fn()} />);
    await settle();
    /** Drop the stream, and measure how long it stays closed (to the second). */
    const drop = () => {
      act(() => stream().onerror?.(new Event("error")));
      let waited = 0;
      while (openStreams().length === 0) {
        act(() => {
          vi.advanceTimersByTime(1000);
        });
        waited += 1000;
      }
      return waited;
    };

    const waits = [drop(), drop(), drop(), drop(), drop(), drop()];
    act(() => stream().emit("hello", {}));

    expect(waits).toEqual([3000, 6000, 12_000, 24_000, 30_000, 30_000]);
    expect(drop()).toBe(3000);
  });

  it("reconnects once when a hook mounts while the stream waits to reconnect", async () => {
    vi.useFakeTimers();
    render(<Listener topics={[boardTopic]} onMessage={vi.fn()} />);
    await settle();
    act(() => stream().onerror?.(new Event("error")));
    const before = FakeEventSource.instances.length;

    render(<Listener topics={[boardTopic]} onMessage={vi.fn()} />);
    await settle();
    act(() => {
      vi.advanceTimersByTime(10_000);
    });

    expect(FakeEventSource.instances).toHaveLength(before + 1);
    expect(openStreams()).toHaveLength(1);
  });

  it("closes the stream when the user signs out", async () => {
    render(<Listener topics={[boardTopic]} onMessage={vi.fn()} />);
    await settle();

    act(() => {
      endLiveSession();
    });

    expect(openStreams()).toHaveLength(0);
  });
});

describe("onLiveStatus", () => {
  it("reports live when nothing is subscribed", () => {
    const status = vi.fn();

    const off = onLiveStatus(status);
    off();

    expect(status).toHaveBeenCalledWith(true);
  });

  it("reports the stream connected on hello, and down when it drops", async () => {
    const status = vi.fn();
    const off = onLiveStatus(status);
    render(<Listener topics={[boardTopic]} onMessage={vi.fn()} />);
    await settle();

    act(() => stream().emit("hello", {}));
    expect(status).toHaveBeenLastCalledWith(true);
    act(() => stream().onerror?.(new Event("error")));

    expect(status).toHaveBeenLastCalledWith(false);
    off();
  });

  it("stops reporting after unsubscribing", async () => {
    const status = vi.fn();
    onLiveStatus(status)();
    render(<Listener topics={[boardTopic]} onMessage={vi.fn()} />);
    await settle();

    act(() => stream().emit("hello", {}));

    expect(status).toHaveBeenCalledTimes(1);
  });
});

describe("useLiveInvalidate", () => {
  function Board({ filter, pollMs }: { filter?: (m: LiveMessage) => boolean; pollMs?: number }) {
    const q = useQuery({
      queryKey: ["board", investigationId],
      queryFn: () => api.get<typeof board>(`/investigations/${investigationId}`),
    });
    useLiveInvalidate([boardTopic], [["board", investigationId]], { filter, pollMs });
    return (
      <>
        <div>{q.data ? q.data.investigation.title : "Loading…"}</div>
        <button type="button" onClick={() => void q.refetch()}>
          Reload
        </button>
      </>
    );
  }

  /** How long the slow server takes to answer: longer than messages of a busy stream are apart. */
  const SLOW_MS = 300;
  /** How far apart the messages of a busy stream are. */
  const BUSY_MS = 100;

  /** The board on a slow server whose every answer has a title of its own ("Version 1", "Version 2", …), as if the
   * board had changed in between. */
  async function setupSlow() {
    vi.useFakeTimers({ toFake: [...FAKED] });
    let answered = 0;
    const http = mockApi({
      "GET /investigations/:id": () =>
        new Promise((done) =>
          setTimeout(() => {
            answered += 1;
            done({ ...board, investigation: { ...board.investigation, title: `Version ${answered}` } });
          }, SLOW_MS),
        ),
    });
    renderPage(<Board />);
    await act(() => vi.advanceTimersByTimeAsync(SLOW_MS));
    await vi.waitFor(() => expect(screen.getByText("Version 1")).toBeInTheDocument());
    await settle();
    act(() => stream().emit("hello", {}));
    const loads = () => http.called(`GET /investigations/${investigationId}`).length;
    return { loads };
  }

  const message = () => act(() => stream().emit("message", { topic: boardTopic, type: "card_created" }));

  async function setup(props: { filter?: (m: LiveMessage) => boolean; pollMs?: number } = {}) {
    vi.useFakeTimers({ toFake: [...FAKED] });
    const http = mockApi({ "GET /investigations/:id": board });
    renderPage(<Board {...props} />);
    await vi.waitFor(() => expect(screen.getByText(board.investigation.title)).toBeInTheDocument());
    await settle();
    const loads = () => http.called(`GET /investigations/${investigationId}`).length;
    return { loads };
  }

  it("refetches once for a burst of messages", async () => {
    const { loads } = await setup();
    act(() => stream().emit("hello", {}));

    act(() => ["a", "b", "c"].forEach((type) => stream().emit("message", { topic: boardTopic, type })));
    await act(() => vi.advanceTimersByTimeAsync(150));

    await vi.waitFor(() => expect(loads()).toBe(2));
  });

  it("waits for the burst to settle before refetching", async () => {
    const { loads } = await setup();
    act(() => stream().emit("hello", {}));

    act(() => stream().emit("message", { topic: boardTopic, type: "card_created" }));
    await act(() => vi.advanceTimersByTimeAsync(149));

    expect(loads()).toBe(1);
  });

  it("ignores messages the filter turns away", async () => {
    const { loads } = await setup({ filter: (m) => m.type !== "presence" });
    act(() => stream().emit("hello", {}));

    act(() => stream().emit("message", { topic: boardTopic, type: "presence" }));
    await act(() => vi.advanceTimersByTimeAsync(1000));

    expect(loads()).toBe(1);
  });

  it("polls while the stream is down", async () => {
    const { loads } = await setup({ pollMs: 5000 });

    await act(() => vi.advanceTimersByTimeAsync(5150));

    await vi.waitFor(() => expect(loads()).toBe(2));
  });

  it("refetches once the stream is back after a drop, for what was published meanwhile (regression W2-FA-3)", async () => {
    const { loads } = await setup();
    act(() => stream().emit("hello", {}));
    act(() => stream().onerror?.(new Event("error"))); // a server restart: messages sent meanwhile are lost

    await act(() => vi.advanceTimersByTimeAsync(3000)); // the reconnect
    act(() => stream().emit("hello", {}));
    await act(() => vi.advanceTimersByTimeAsync(150));

    await vi.waitFor(() => expect(loads()).toBe(2));
  });

  it("refetches once in a tab that shares another tab's stream, when it is back after a drop (regression W2-FA-3)", async () => {
    vi.useFakeTimers({ toFake: [...FAKED] });
    shareTabs();
    const leader = new LiveHub(); // another tab, which holds the stream
    const off = leader.subscribe([wsTopic], vi.fn());
    await act(() => vi.advanceTimersByTimeAsync(0));
    const http = mockApi({ "GET /investigations/:id": board });
    renderPage(<Board />);
    await vi.waitFor(() => expect(screen.getByText(board.investigation.title)).toBeInTheDocument());
    await act(() => vi.advanceTimersByTimeAsync(1000)); // this page's topics reach the leader
    expect(stream().url).toContain(encodeURIComponent(boardTopic));
    act(() => stream().emit("hello", {}));
    act(() => stream().onerror?.(new Event("error")));

    await act(() => vi.advanceTimersByTimeAsync(3000)); // the leader reconnects
    act(() => stream().emit("hello", {}));
    await act(() => vi.advanceTimersByTimeAsync(1000));

    await vi.waitFor(() => expect(http.called(`GET /investigations/${investigationId}`)).toHaveLength(2));
    off();
    leader.close();
  });

  it("does not refetch on the first hello, when nothing was missed", async () => {
    const { loads } = await setup();

    act(() => stream().emit("hello", {}));
    await act(() => vi.advanceTimersByTimeAsync(1000));

    expect(loads()).toBe(1);
  });

  it("does not poll while the stream is connected", async () => {
    const { loads } = await setup({ pollMs: 5000 });
    act(() => stream().emit("hello", {}));

    await act(() => vi.advanceTimersByTimeAsync(20_000));

    expect(loads()).toBe(1);
  });

  it("lets a refetch land while messages keep coming faster than the server answers (regression: each message cut off the refetch under way, so a busy stream froze the page)", async () => {
    await setupSlow();

    for (let i = 0; i < 20; i++) {
      message();
      await act(() => vi.advanceTimersByTimeAsync(BUSY_MS));
    }

    expect(screen.queryByText("Version 1")).not.toBeInTheDocument();
  });

  it("refetches once more after the refetch under way, for a message that arrived while it ran", async () => {
    const { loads } = await setupSlow();

    message();
    await act(() => vi.advanceTimersByTimeAsync(250)); // its refetch is under way
    message();
    await act(() => vi.advanceTimersByTimeAsync(5000));

    expect(loads()).toBe(3);
    expect(screen.getByText("Version 3")).toBeInTheDocument();
  });

  it("refetches again after a refetch that was under way when the message came, which may have read before it", async () => {
    const { loads } = await setupSlow();

    act(() => screen.getByRole("button", { name: "Reload" }).click());
    await act(() => vi.advanceTimersByTimeAsync(BUSY_MS));
    message();
    await act(() => vi.advanceTimersByTimeAsync(5000));

    expect(loads()).toBe(3);
    expect(screen.getByText("Version 3")).toBeInTheDocument();
  });
});
