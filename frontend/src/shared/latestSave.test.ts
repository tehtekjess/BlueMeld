import { describe, expect, it } from "vitest";
import { latestSaver } from "./latestSave";

/** A send whose saves wait until the test settles them, in any order. */
function heldSend() {
  const sent: string[] = [];
  const settle: { ok: () => void; fail: (e: unknown) => void }[] = [];
  const send = (value: string): Promise<void> =>
    new Promise<void>((ok, fail) => {
      sent.push(value);
      settle.push({ ok, fail });
    });
  return { sent, send, settle: (i: number) => settle[i]! };
}

/** Let every pending promise callback run. */
const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

describe("latestSaver", () => {
  it("sends a value at once when nothing is in flight", async () => {
    const h = heldSend();
    const saver = latestSaver(h.send);

    const done = saver.save("a");

    expect(h.sent).toEqual(["a"]);
    expect(saver.busy()).toBe(true);
    h.settle(0).ok();
    await expect(done).resolves.toBeUndefined();
    expect(saver.busy()).toBe(false);
  });

  it("waits for the save in flight, then sends only the latest value", async () => {
    const h = heldSend();
    const saver = latestSaver(h.send);
    const first = saver.save("a");
    const second = saver.save("b");
    const third = saver.save("c");

    expect(h.sent).toEqual(["a"]);
    h.settle(0).ok();
    await first;
    expect(h.sent).toEqual(["a", "c"]);
    h.settle(1).ok();

    await expect(Promise.all([second, third])).resolves.toEqual([undefined, undefined]);
    expect(saver.busy()).toBe(false);
  });

  it("sends the latest value after a failed save, and reports each failure to its own callers", async () => {
    const h = heldSend();
    const saver = latestSaver(h.send);
    const first = saver.save("a");
    const second = saver.save("b");

    h.settle(0).fail(new Error("Busy"));
    await expect(first).rejects.toThrow("Busy");
    expect(h.sent).toEqual(["a", "b"]);
    h.settle(1).fail(new Error("Closed"));

    await expect(second).rejects.toThrow("Closed");
    expect(saver.busy()).toBe(false);
  });

  it("treats a send that throws at once as a failed save, and carries on", async () => {
    const sent: string[] = [];
    const saver = latestSaver((v: string) => {
      sent.push(v);
      if (v === "bad") throw new Error("Refused");
      return Promise.resolve();
    });

    await expect(saver.save("bad")).rejects.toThrow("Refused");
    await expect(saver.save("good")).resolves.toBeUndefined();
    expect(sent).toEqual(["bad", "good"]);
  });

  it("starts afresh once everything has settled", async () => {
    const h = heldSend();
    const saver = latestSaver(h.send);
    void saver.save("a");
    h.settle(0).ok();
    await flush();

    void saver.save("b");

    expect(h.sent).toEqual(["a", "b"]);
  });
});
