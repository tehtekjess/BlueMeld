import { createRef, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import type { Card, CardKind } from "@shared/types";
import { held } from "../../../test/held";
import { latestToast, mockApi, renderPage, reply } from "../../../test/render";
import { me, recordedBoard } from "../boardTestKit";
import { card, recordedCards } from "../page/pageTestKit";
import { Composer, type ComposerHandle, type ComposerProps } from "./Composer";

const invId = recordedBoard.investigation.id;
const CARDS = `POST /investigations/${invId}/cards`;
const note = recordedCards.find((c) => c.kind === "note")!;
const TS = "2026-09-21T14:31:07Z";

/** The server's answer to a new card: the card, with the next id. */
function created(o: Partial<Card> = {}) {
  let n = 0;
  return (c: { body: { body: string; kind: CardKind } }) =>
    card({ id: `crd_new${++n}`, body: c.body.body, kind: c.body.kind, ...o });
}

function routes(extra: Record<string, unknown> = {}) {
  return mockApi({
    "POST /investigations/:id/cards": created(),
    "PATCH /cards/:id": {},
    "DELETE /cards/:id/lock": {},
    "POST /investigations/:id/coach": {},
    "POST /investigations/:id/evidence": {},
    ...extra,
  });
}

function compose(o: Partial<ComposerProps> = {}) {
  const props = {
    invId,
    onChanged: vi.fn(),
    onDraftCard: vi.fn(),
    onExcerpt: vi.fn(),
    onClearReply: vi.fn(),
    ...o,
  };
  const ref = createRef<ComposerHandle>();
  const out = renderPage(<Composer ref={ref} {...props} />, { me });
  return { ...out, props, ref };
}

function box(): HTMLTextAreaElement {
  return screen.getByRole<HTMLTextAreaElement>("textbox", { name: "New card" });
}

function type(text: string): void {
  fireEvent.change(box(), { target: { value: text } });
}

function bodies(api: ReturnType<typeof mockApi>, key = CARDS) {
  return api.called(key).map((c) => c.body as Record<string, unknown>);
}

function paste(o: { text?: string; files?: File[] }): boolean {
  return fireEvent.paste(box(), {
    clipboardData: { files: o.files ?? [], getData: () => o.text ?? "" },
  });
}

function fileInput(): HTMLInputElement {
  return document.querySelector<HTMLInputElement>('input[type="file"]')!;
}

const png = new File(["png"], "shot.png", { type: "image/png" });
const log = new File(["log"], "proxy.log", { type: "text/plain" });

describe("Composer: the draft card", () => {
  it("saves the first text after a pause as a new note, then shows Saved", async () => {
    const api = routes();
    const { props } = compose();

    type("Pulling the proxy logs");
    expect(bodies(api)).toEqual([]);

    await waitFor(() => expect(bodies(api)).toEqual([{ body: "Pulling the proxy logs", kind: "note", meta: {} }]));
    expect(await screen.findByText("Saved")).toBeInTheDocument();
    expect(props.onDraftCard).toHaveBeenCalledWith("crd_new1");
    expect(props.onChanged).toHaveBeenCalled();
  });

  it("updates the card on later pauses", async () => {
    const api = routes();
    compose();
    type("Pulling");
    await waitFor(() => expect(bodies(api)).toHaveLength(1));

    type("Pulling the proxy logs");

    await waitFor(() => expect(bodies(api, "PATCH /cards/crd_new1")).toEqual([{ body: "Pulling the proxy logs" }]));
    expect(bodies(api)).toHaveLength(1);
  });

  it("Enter finishes the card: it is saved, unlocked, and the box empties", async () => {
    const api = routes();
    const { props } = compose();
    type("Proxy logs show the beacon");

    fireEvent.keyDown(box(), { key: "Enter" });

    await waitFor(() => expect(api.called("DELETE /cards/crd_new1/lock")).toHaveLength(1));
    expect(bodies(api)).toEqual([{ body: "Proxy logs show the beacon", kind: "note", meta: {} }]);
    expect(box()).toHaveValue("");
    expect(props.onDraftCard).toHaveBeenLastCalledWith(null);
    expect(props.onClearReply).toHaveBeenCalled();
    expect(screen.queryByText("Saved")).not.toBeInTheDocument();
  });

  it("Enter waits for a save already in flight instead of saving an empty box", async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const api = routes({
      "POST /investigations/:id/cards": async (c: { body: { body: string } }) => {
        await held;
        return card({ id: "crd_slow", body: c.body.body });
      },
    });
    compose();
    type("Proxy");
    expect(await screen.findByText("Saving…")).toBeInTheDocument();
    type("");

    fireEvent.keyDown(box(), { key: "Enter" });
    release();

    await waitFor(() => expect(api.called("DELETE /cards/crd_slow/lock")).toHaveLength(1));
    expect(bodies(api)).toHaveLength(1);
  });

  it("Enter during the first save makes one card, not two (regression KD-29)", async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const slow = created();
    const api = routes({
      "POST /investigations/:id/cards": async (c: { body: { body: string; kind: CardKind } }) => (await held, slow(c)),
    });
    compose();
    type("Proxy logs show the beacon");
    expect(await screen.findByText("Saving…")).toBeInTheDocument();

    fireEvent.keyDown(box(), { key: "Enter" });
    release();

    await waitFor(() => expect(box()).toHaveValue(""));
    expect(bodies(api)).toHaveLength(1);
    expect(api.called("DELETE /cards/crd_new1/lock")).toHaveLength(1);
  });

  it("a double Enter makes one card (regression KD-29)", async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const slow = created();
    const api = routes({
      "POST /investigations/:id/cards": async (c: { body: { body: string; kind: CardKind } }) => (await held, slow(c)),
    });
    compose();
    type("Proxy logs show the beacon");

    fireEvent.keyDown(box(), { key: "Enter" });
    fireEvent.keyDown(box(), { key: "Enter" });
    release();

    await waitFor(() => expect(box()).toHaveValue(""));
    expect(bodies(api)).toHaveLength(1);
  });

  it.each([
    ["Shift+Enter", { key: "Enter", shiftKey: true }],
    ["Enter while composing", { key: "Enter", isComposing: true }],
  ])("%s doesn't finish the card", (_what, init) => {
    const api = routes();
    compose();
    type("line one");

    fireEvent.keyDown(box(), init);

    expect(box()).toHaveValue("line one");
    expect(api.calls.filter((c) => c.method === "DELETE")).toEqual([]);
  });

  it("Escape leaves the box", () => {
    routes();
    compose();
    box().focus();

    fireEvent.keyDown(box(), { key: "Escape" });

    expect(box()).not.toHaveFocus();
  });

  it("offers Done only once there is text", async () => {
    const api = routes();
    compose();
    expect(screen.queryByRole("button", { name: /Done/ })).not.toBeInTheDocument();
    type("   ");
    expect(screen.queryByRole("button", { name: /Done/ })).not.toBeInTheDocument();
    type("Ready");

    fireEvent.click(screen.getByRole("button", { name: /Done/ }));

    await waitFor(() => expect(bodies(api)).toEqual([{ body: "Ready", kind: "note", meta: {} }]));
  });

  it("finishing an empty box saves nothing", async () => {
    const api = routes();
    const { props } = compose();

    fireEvent.keyDown(box(), { key: "Enter" });

    await waitFor(() => expect(props.onChanged).toHaveBeenCalled());
    expect(api.calls.filter((c) => c.method !== "GET")).toEqual([]); // it reads the coach status, and writes nothing
  });

  it("says why a save failed, and saves again on the next pause", async () => {
    let fail = true;
    const api = routes({
      "POST /investigations/:id/cards": (c: { body: { body: string } }) =>
        fail ? reply(409, { detail: "The board is closed" }) : card({ id: "crd_ok", body: c.body.body }),
    });
    compose();
    type("First try");

    expect(await screen.findByText("The board is closed")).toBeInTheDocument();
    expect(screen.queryByText("Saving…")).not.toBeInTheDocument();
    fail = false;
    type("Second try");

    await waitFor(() => expect(bodies(api).map((b) => b.body)).toEqual(["First try", "Second try"]));
  });

  it("keeps the text, and the card, when Enter's save fails (regression KD-28)", async () => {
    let fail = true;
    const api = routes({
      "PATCH /cards/:id": () => (fail ? reply(409, { detail: "The board is closed" }) : {}),
    });
    const { props } = compose();
    type("Proxy logs");
    await screen.findByText("Saved");
    type("Proxy logs show the beacon");

    fireEvent.keyDown(box(), { key: "Enter" });

    await waitFor(() => expect(latestToast()).toHaveTextContent("The board is closed"));
    expect(box()).toHaveValue("Proxy logs show the beacon");
    expect(screen.getByText("Not saved")).toBeInTheDocument();
    expect(api.called("DELETE /cards/crd_new1/lock")).toEqual([]);
    expect(props.onDraftCard).not.toHaveBeenCalledWith(null);
    fail = false;
    fireEvent.keyDown(box(), { key: "Enter" });
    await waitFor(() => expect(box()).toHaveValue(""));
    expect(bodies(api, "PATCH /cards/crd_new1").map((b) => b.body)).toEqual([
      "Proxy logs show the beacon",
      "Proxy logs show the beacon",
    ]);
  });

  it("keeps the text when Enter can't create the card (regression KD-28)", async () => {
    routes({ "POST /investigations/:id/cards": reply(409, { detail: "The board is closed" }) });
    compose();
    type("Proxy logs show the beacon");

    fireEvent.click(screen.getByRole("button", { name: /Done/ }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("The board is closed"));
    expect(box()).toHaveValue("Proxy logs show the beacon");
  });

  it("saves the text when the composer goes away before the pause", async () => {
    const api = routes();
    const { unmount } = compose();
    type("Leaving the board mid-sentence");

    unmount();

    await waitFor(() => expect(bodies(api).map((b) => b.body)).toEqual(["Leaving the board mid-sentence"]));
  });

  it("saves on the way out with the reply and callbacks it has then (regression KD-30)", async () => {
    const api = routes();
    const changed: string[] = [];
    function Harness() {
      const [replyTo, setReplyTo] = useState<Card | null>(null);
      const [shown, setShown] = useState(true);
      return (
        <>
          <button onClick={() => setReplyTo(note)}>reply</button>
          <button onClick={() => setShown(false)}>leave</button>
          {shown && (
            <Composer invId={invId} replyTo={replyTo} onChanged={() => changed.push(replyTo ? "reply" : "first")} />
          )}
        </>
      );
    }
    renderPage(<Harness />, { me });
    type("Agreed, pulling FS-01 next");
    fireEvent.click(screen.getByRole("button", { name: "reply" }));

    fireEvent.click(screen.getByRole("button", { name: "leave" }));

    await waitFor(() => expect(changed).toEqual(["reply"]));
    expect(bodies(api)).toEqual([
      expect.objectContaining({ body: "Agreed, pulling FS-01 next", reply_to_id: note.id }),
    ]);
  });

  it.each([
    [1, 2],
    [2, 2],
    [3, 3],
    [10, 10],
    [11, 10],
  ])("grows to fit %i lines: %i rows", (lines, rows) => {
    routes();
    compose();

    type(Array.from({ length: lines }, (_, i) => `line ${i + 1}`).join("\n"));

    expect(box()).toHaveAttribute("rows", String(rows));
  });
});

describe("Composer: saves in flight", () => {
  /** The pause after the last keystroke before the card saves. */
  const PAUSE_MS = 500;

  afterEach(() => {
    vi.useRealTimers();
  });

  /** Type `text` and let the pause pass. */
  async function typeAndPause(text: string): Promise<void> {
    type(text);
    await act(() => vi.advanceTimersByTimeAsync(PAUSE_MS));
  }

  it("waits for the update in flight, then saves only the latest text (regression: an older save could land last)", async () => {
    vi.useFakeTimers();
    const patch = held({});
    const api = routes({ "PATCH /cards/:id": patch.handler });
    compose();
    await typeAndPause("Pulling");

    await typeAndPause("Pulling the");
    await typeAndPause("Pulling the proxy");
    await typeAndPause("Pulling the proxy logs");

    expect(bodies(api, "PATCH /cards/crd_new1")).toEqual([{ body: "Pulling the" }]);
    patch.release(0);
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(bodies(api, "PATCH /cards/crd_new1")).toEqual([{ body: "Pulling the" }, { body: "Pulling the proxy logs" }]);
    expect(screen.getByText("Saving…")).toBeInTheDocument();
    patch.release(1);
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(screen.getByText("Saved")).toBeInTheDocument();
  });

  it("Enter during an update waits for it, then saves the rest once (regression: an older save could land last)", async () => {
    vi.useFakeTimers();
    const patch = held({});
    const api = routes({ "PATCH /cards/:id": patch.handler });
    compose();
    await typeAndPause("Pulling");
    await typeAndPause("Pulling the");
    type("Pulling the proxy logs");

    fireEvent.keyDown(box(), { key: "Enter" });
    await act(() => vi.advanceTimersByTimeAsync(0));

    expect(bodies(api, "PATCH /cards/crd_new1")).toEqual([{ body: "Pulling the" }]);
    patch.release(0);
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(bodies(api, "PATCH /cards/crd_new1")).toEqual([{ body: "Pulling the" }, { body: "Pulling the proxy logs" }]);
    expect(api.called("DELETE /cards/crd_new1/lock")).toEqual([]);
    patch.release(1);
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(api.called("DELETE /cards/crd_new1/lock")).toHaveLength(1);
    expect(box()).toHaveValue("");
  });
});

describe("Composer: the lock of the card being written", () => {
  /** The pause after the last keystroke before the card saves, and how often the lock is renewed. */
  const PAUSE_MS = 500;
  const RENEW_MS = 20_000;
  const LOCK = "POST /cards/crd_new1/lock";

  afterEach(() => {
    vi.useRealTimers();
  });

  it("renews the lock every 20 s as one still being written, so a long pause is not an edit (SPEC 2.2)", async () => {
    vi.useFakeTimers();
    const api = routes({ "POST /cards/:id/lock": {} });
    compose();
    type("Pulling");
    await act(() => vi.advanceTimersByTimeAsync(PAUSE_MS));

    await act(() => vi.advanceTimersByTimeAsync(2 * RENEW_MS));

    expect(bodies(api, LOCK)).toEqual([{ writing: true }, { writing: true }]);
  });

  it("renews no lock before the card exists, nor after it is finished", async () => {
    vi.useFakeTimers();
    const api = routes({ "POST /cards/:id/lock": {} });
    compose();
    await act(() => vi.advanceTimersByTimeAsync(RENEW_MS));
    type("Pulling");
    await act(() => vi.advanceTimersByTimeAsync(PAUSE_MS));

    fireEvent.keyDown(box(), { key: "Enter" });
    await act(() => vi.advanceTimersByTimeAsync(RENEW_MS));

    expect(api.called("DELETE /cards/crd_new1/lock")).toHaveLength(1);
    expect(api.calls.filter((c) => c.method === "POST" && c.path.endsWith("/lock"))).toEqual([]);
  });
});

describe("Composer: kinds", () => {
  it("saves a query with its platform, and remembers the platform", async () => {
    const api = routes();
    compose();
    fireEvent.click(screen.getByRole("tab", { name: "Query" }));
    expect(box()).toHaveAttribute("placeholder", expect.stringMatching(/^Paste or write the query you ran/));
    expect(screen.getByRole("combobox", { name: "Query platform" })).toHaveValue("Splunk");

    fireEvent.change(screen.getByRole("combobox", { name: "Query platform" }), { target: { value: "Elastic" } });
    type('index=proxy dest="203.0.113.44"');

    await waitFor(() =>
      expect(bodies(api)).toEqual([
        { body: 'index=proxy dest="203.0.113.44"', kind: "query", meta: { platform: "Elastic" } },
      ]),
    );
    expect(localStorage.getItem("bluemeld.query.platform")).toBe("Elastic");
  });

  it("starts a query on the platform used last", () => {
    localStorage.setItem("bluemeld.query.platform", "Sentinel");
    routes();
    compose();

    fireEvent.click(screen.getByRole("tab", { name: "Query" }));

    expect(screen.getByRole("combobox", { name: "Query platform" })).toHaveValue("Sentinel");
  });

  it("fixes the kind once the card is saved", async () => {
    const api = routes();
    compose();
    fireEvent.click(screen.getByRole("tab", { name: "Query" }));
    type("index=proxy");
    await waitFor(() => expect(bodies(api)).toHaveLength(1));
    await screen.findByText("Saved");

    fireEvent.click(screen.getByRole("tab", { name: "Note" }));

    expect(screen.getByRole("tab", { name: "Query" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByTitle("The card's kind is set once it is saved; finish it to switch")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Query platform" })).toBeDisabled();
  });

  it("goes back to a note after an excerpt is finished", async () => {
    const api = routes();
    compose();
    fireEvent.click(screen.getByRole("tab", { name: "Excerpt" }));
    expect(box()).toHaveClass("mono");
    type(`${TS} proxy GET /update/stage2.bin`);

    fireEvent.keyDown(box(), { key: "Enter" });

    await waitFor(() => expect(screen.getByRole("tab", { name: "Note" })).toHaveAttribute("aria-selected", "true"));
    expect(bodies(api).map((b) => b.kind)).toEqual(["excerpt"]);
  });

  it("keeps a query after it is finished", async () => {
    routes();
    compose();
    fireEvent.click(screen.getByRole("tab", { name: "Query" }));
    type("index=proxy");

    fireEvent.keyDown(box(), { key: "Enter" });

    await waitFor(() => expect(box()).toHaveValue(""));
    expect(screen.getByRole("tab", { name: "Query" })).toHaveAttribute("aria-selected", "true");
  });

  it("offers Log a check beside the box, which opens without saving a card", () => {
    const api = routes();
    const onCheck = vi.fn();
    compose({ onCheck });

    fireEvent.click(screen.getByRole("button", { name: /Log a check/ }));

    expect(onCheck).toHaveBeenCalled();
    expect(api.calls.filter((c) => c.method !== "GET")).toEqual([]); // it reads the coach status, and writes nothing
  });

  it("offers no Log a check to whoever can't log one", () => {
    routes();
    compose();

    expect(screen.queryByRole("button", { name: /Log a check/ })).not.toBeInTheDocument();
  });
});

describe("Composer: replies", () => {
  it("quotes the card replied to, cut to 80 characters, and saves the reply under it", async () => {
    const long = { ...note, body: `${"a".repeat(80)}TAIL` };
    const api = routes();
    const { props } = compose({ replyTo: long });

    expect(screen.getByText(`Replying to ${note.author_name}:`, { exact: false })).toBeInTheDocument();
    expect(screen.getByText("a".repeat(80))).toBeInTheDocument();
    type("Agreed, pulling FS-01 next");
    await waitFor(() => expect(bodies(api)[0]).toMatchObject({ reply_to_id: note.id }));
    fireEvent.click(screen.getByRole("button", { name: "cancel" }));

    expect(props.onClearReply).toHaveBeenCalled();
  });

  /** The composer with a Reply button outside it, as a card's Reply sets the target on the board. */
  function ReplyHarness() {
    const [replyTo, setReplyTo] = useState<Card | null>(null);
    return (
      <>
        <button onClick={() => setReplyTo(note)}>reply</button>
        <Composer invId={invId} replyTo={replyTo} onClearReply={() => setReplyTo(null)} onChanged={() => undefined} />
      </>
    );
  }

  it("makes the card a reply when Reply comes after its first save (regression W2-FA T2#1: the reply was lost)", async () => {
    const api = routes({ "DELETE /cards/:id": {} });
    renderPage(<ReplyHarness />, { me });
    type("Agreed");
    await waitFor(() => expect(bodies(api)).toHaveLength(1), { timeout: 2000 }); // the card exists, no reply

    fireEvent.click(screen.getByRole("button", { name: "reply" }));
    type("Agreed, pulling FS-01 next");
    fireEvent.keyDown(box(), { key: "Enter" });
    await waitFor(() => expect(box()).toHaveValue(""));

    // posted again as the reply the banner showed; the first, unfinished card goes
    expect(bodies(api)).toEqual([
      expect.not.objectContaining({ reply_to_id: note.id }),
      expect.objectContaining({ body: "Agreed, pulling FS-01 next", reply_to_id: note.id }),
    ]);
    expect(api.called("DELETE /cards/crd_new1")).toHaveLength(1);
    expect(api.called("PATCH /cards/crd_new1")).toHaveLength(0);
  });

  it("keeps a card the coach was asked about when Reply comes later, rather than ask the coach twice", async () => {
    const api = routes({ "DELETE /cards/:id": {} });
    renderPage(<ReplyHarness />, { me });
    type("@coach what next?");
    await waitFor(() => expect(bodies(api)).toHaveLength(1), { timeout: 2000 });

    fireEvent.click(screen.getByRole("button", { name: "reply" }));
    type("@coach what next? On FS-01");
    fireEvent.keyDown(box(), { key: "Enter" });
    await waitFor(() => expect(box()).toHaveValue(""));

    expect(bodies(api)).toHaveLength(1);
    expect(api.called("DELETE /cards/crd_new1")).toHaveLength(0);
  });
});

describe("Composer: @coach", () => {
  it.each([
    [false, "coach will answer"],
    [true, "the coach is paused"],
  ])("marks an @coach card (paused: %s): %s", (coachPaused, badge) => {
    routes();
    compose({ coachPaused });

    type("@coach what next?");

    expect(screen.getByText(badge)).toBeInTheDocument();
  });

  /** The person's coach, answering their question on this board until `untilMs` from now. */
  function answeringUntil(untilMs: number) {
    return {
      busy: {
        investigation_id: invId,
        since: new Date().toISOString(),
        until: new Date(Date.now() + untilMs).toISOString(),
      },
      model_available: true,
      source: "model",
      paused: false,
      allowance: { per_hour: 10, used_hour: 1, per_day: 50, used_day: 1 },
    };
  }

  it("says an @coach will wait while the coach is still answering the person's last question", async () => {
    routes({ "GET /me/coach": answeringUntil(3 * 60_000) });
    compose();
    await screen.findByText(/The coach is answering your question/);

    type("@coach and now?");

    expect(screen.getByText("the coach is still answering your last question")).toBeInTheDocument();
  });

  it("says the coach will answer once the time it held the person is up", async () => {
    routes({ "GET /me/coach": answeringUntil(-1) });
    compose();
    await screen.findByRole("tab", { name: "Question bank" }); // the coach line, not answering

    type("@coach and now?");

    expect(screen.getByText("coach will answer")).toHaveClass("badge-coach");
  });

  it.each([["see @coaching notes"], ["mail bob@coach.example"]])(
    "shows no coach badge for %s, which is no @coach mention (regression: the badge matched any '@coach')",
    (text) => {
      routes();
      compose();

      type(text);

      expect(screen.queryByText("coach will answer")).not.toBeInTheDocument();
    },
  );

  it("asks the coach when the mention was added after the first save", async () => {
    const api = routes();
    compose();
    type("Stuck on the lateral movement");
    await waitFor(() => expect(bodies(api)).toHaveLength(1));
    type("Stuck on the lateral movement @coach");

    fireEvent.keyDown(box(), { key: "Enter" });

    await waitFor(() =>
      expect(bodies(api, `POST /investigations/${invId}/coach`)).toEqual([
        { message: "Stuck on the lateral movement @coach", reply_to_id: "crd_new1" },
      ]),
    );
  });

  it("doesn't ask again when the card was created with the mention", async () => {
    const api = routes();
    compose();
    type("@coach what next?");
    await waitFor(() => expect(bodies(api)).toHaveLength(1));

    fireEvent.keyDown(box(), { key: "Enter" });

    await waitFor(() => expect(api.called("DELETE /cards/crd_new1/lock")).toHaveLength(1));
    expect(bodies(api, `POST /investigations/${invId}/coach`)).toEqual([]);
  });

  it("says the card is saved when the coach can't answer it", async () => {
    routes({ "POST /investigations/:id/coach": reply(409, { detail: "The coach is paused by the Fusion cell" }) });
    compose();
    type("Stuck");
    await screen.findByText("Saved");
    type("Stuck @coach");

    fireEvent.keyDown(box(), { key: "Enter" });

    expect(
      await screen.findByText("Your card is saved; the coach won't answer it. The coach is paused by the Fusion cell"),
    ).toBeInTheDocument();
  });
});

describe("Composer: paste", () => {
  it("turns pasted log lines into an excerpt card at once", async () => {
    const api = routes();
    const { props } = compose();

    const kept = paste({ text: `${TS} proxy GET /a\r\n${TS} proxy POST /beacon` });

    expect(kept).toBe(false); // the paste doesn't land in the box
    await waitFor(() =>
      expect(bodies(api)).toEqual([{ body: `${TS} proxy GET /a\n${TS} proxy POST /beacon`, kind: "excerpt" }]),
    );
    await waitFor(() => expect(props.onExcerpt).toHaveBeenCalledWith(expect.objectContaining({ id: "crd_new1" })));
    expect(api.called("DELETE /cards/crd_new1/lock")).toHaveLength(1);
    expect(props.onChanged).toHaveBeenCalled();
  });

  it.each([
    ["a timestamped line over 30 characters", `${TS} ${"x".repeat(10)}`, true],
    ["a timestamped line of exactly 30 characters", `${TS} ${"x".repeat(9)}`, false],
    ["one line without a time", "203.0.113.44 is the C2", false],
    ["blank lines around one line", "\n\nWKS-FIN-07\n\n", false],
  ])("%s: excerpt %s", async (_what, text, excerpt) => {
    const api = routes();
    compose();

    paste({ text });

    await waitFor(() => expect(bodies(api).length).toBe(excerpt ? 1 : 0));
  });

  it("leaves a paste in the box when it already has text", () => {
    const api = routes();
    compose();
    type("See:");

    expect(paste({ text: "line 1\nline 2" })).toBe(true);
    expect(bodies(api)).toEqual([]);
  });

  it("leaves a pasted query in the box with its platform", () => {
    const api = routes();
    compose();
    fireEvent.click(screen.getByRole("tab", { name: "Query" }));

    expect(paste({ text: "index=proxy\n| stats count by dest" })).toBe(true);
    expect(bodies(api)).toEqual([]);
  });

  it("says why a pasted excerpt could not be saved", async () => {
    routes({ "POST /investigations/:id/cards": reply(413, { detail: "The excerpt is too long" }) });
    const { props } = compose();

    paste({ text: "line 1\nline 2" });

    expect(await screen.findByText("The excerpt is too long")).toBeInTheDocument();
    expect(props.onExcerpt).not.toHaveBeenCalled();
  });

  it("uploads pasted files as evidence", async () => {
    const api = routes();
    const { props } = compose();

    expect(paste({ files: [png] })).toBe(false);

    expect(await screen.findByText("Screenshot added as evidence (hashed)")).toBeInTheDocument();
    expect(api.called(`POST /investigations/${invId}/evidence`)).toHaveLength(1);
    expect(props.onChanged).toHaveBeenCalled();
  });
});

describe("Composer: files", () => {
  it("uploads each picked file, and one refused file doesn't stop the rest", async () => {
    let n = 0;
    const api = routes({
      "POST /investigations/:id/evidence": () =>
        ++n === 1 ? reply(413, { detail: "The file is over the 25 MB limit" }) : {},
    });
    const { props } = compose();

    fireEvent.change(fileInput(), { target: { files: [png, log] } });

    expect(await screen.findByText("The file is over the 25 MB limit")).toBeInTheDocument();
    expect(await screen.findByText("File added as evidence (hashed)")).toBeInTheDocument();
    expect(api.called(`POST /investigations/${invId}/evidence`)).toHaveLength(2);
    await waitFor(() => expect(props.onChanged).toHaveBeenCalled());
    expect(fileInput()).toHaveValue("");
  });

  it("uploads files dropped on it", async () => {
    const api = routes();
    compose();
    const composer = box().closest<HTMLElement>(".composer")!;

    expect(fireEvent.dragOver(composer, { dataTransfer: { types: ["Files"], files: [log] } })).toBe(false);
    expect(fireEvent.dragOver(composer, { dataTransfer: { types: ["text/plain"], files: [] } })).toBe(true);
    expect(fireEvent.drop(composer, { dataTransfer: { types: ["text/plain"], files: [] } })).toBe(true);
    fireEvent.drop(composer, { dataTransfer: { types: ["Files"], files: [log] } });

    await waitFor(() => expect(api.called(`POST /investigations/${invId}/evidence`)).toHaveLength(1));
  });

  it("Attach opens the picker for any file; the handle can ask for some", () => {
    routes();
    const { ref } = compose();
    const click = vi.spyOn(fileInput(), "click");

    ref.current!.pickFile("image/*");
    expect(fileInput().accept).toBe("image/*");
    fireEvent.click(screen.getByRole("button", { name: /Attach/ }));

    expect(fileInput().accept).toBe("");
    expect(click).toHaveBeenCalledTimes(2);
  });

  it("ignores a change without files", () => {
    const api = routes();
    compose();

    fireEvent.change(fileInput(), { target: { files: null } });

    expect(api.calls.filter((c) => c.method !== "GET")).toEqual([]); // it reads the coach status, and writes nothing
  });
});

describe("Composer: the handle and read-only boards", () => {
  it("focus(text) puts the text in the box, to be saved like typed text", async () => {
    const api = routes();
    const { ref } = compose();

    ref.current!.focus("beacon to 203.0.113.44");

    await waitFor(() => expect(box()).toHaveFocus());
    expect(box()).toHaveValue("beacon to 203.0.113.44");
    fireEvent.keyDown(box(), { key: "Enter" });
    await waitFor(() => expect(bodies(api).map((b) => b.body)).toEqual(["beacon to 203.0.113.44"]));
  });

  it("says why the board is read-only instead of the box", () => {
    routes();
    compose({ disabled: true, disabledReason: "Read-only." });

    expect(screen.getByText("Read-only.")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "New card" })).not.toBeInTheDocument();
  });

  it("says the board is read-only when there is no particular reason", () => {
    routes();
    const { ref } = compose({ disabled: true });

    ref.current!.pickFile("image/*");

    expect(screen.getByText("This board is read-only.")).toBeInTheDocument();
  });
});
