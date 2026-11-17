import { afterEach, describe, expect, it, vi } from "vitest";
import board from "../../../test/fixtures/api/investigation.json";
import adjacent from "../../../test/fixtures/api/investigation-adjacent.json";
import { loadHops, saveHops, type HopEntry } from "./hops";

const KEY = "bluemeld.hops";
const other = adjacent[0]!.investigation;
const here: HopEntry = {
  id: board.investigation.id,
  ws: board.investigation.workspace_id,
  number: board.investigation.number,
  title: board.investigation.title,
  to: other.id,
};
const there: HopEntry = { id: other.id, ws: here.ws, number: other.number, title: other.title, to: here.id };

/** `n` breadcrumbs, numbered from 1. */
function trail(n: number): HopEntry[] {
  return Array.from({ length: n }, (_, i) => ({ ...here, id: `inv_${i + 1}`, number: i + 1 }));
}

afterEach(() => vi.restoreAllMocks());

describe("loadHops", () => {
  it("is empty when nothing was stored", () => {
    expect(loadHops()).toEqual([]);
  });

  it("reads the stored breadcrumbs, oldest first", () => {
    sessionStorage.setItem(KEY, JSON.stringify([here, there]));

    expect(loadHops()).toEqual([here, there]);
  });

  it("drops entries that aren't breadcrumbs", () => {
    sessionStorage.setItem(
      KEY,
      JSON.stringify([
        here,
        null,
        "inv_1",
        { ...there, number: "2" },
        { ...there, ws: undefined },
        { ...there, to: undefined },
        there,
      ]),
    );

    expect(loadHops()).toEqual([here, there]);
  });

  it.each([
    ["not JSON", "{oops"],
    ["not a list", JSON.stringify({ id: here.id })],
  ])("is empty when the stored value is %s", (_what, raw) => {
    sessionStorage.setItem(KEY, raw);

    expect(loadHops()).toEqual([]);
  });

  it("is empty when storage can't be read", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });

    expect(loadHops()).toEqual([]);
  });
});

describe("saveHops", () => {
  it.each([
    [0, 0],
    [1, 1],
    [20, 20],
    [21, 20],
  ])("keeps the last of %i breadcrumbs: %i", (n, kept) => {
    saveHops(trail(n));

    expect(loadHops()).toHaveLength(kept);
    expect(loadHops().at(-1)).toEqual(trail(n).at(-1));
  });

  it("drops the oldest when there are too many", () => {
    saveHops(trail(21));

    expect(loadHops()[0]!.number).toBe(2);
  });

  it("does nothing when storage is full or blocked", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });

    expect(() => saveHops([here])).not.toThrow();
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });
});
