import { describe, expect, it, vi } from "vitest";
import { RedrawIndex } from "./canvasRedraw";

describe("redrawing what moved", () => {
  it("redraws the shapes that follow the systems that moved, and no others", () => {
    const index = new RedrawIndex(["lines"]);
    const ab = vi.fn();
    const cd = vi.fn();
    index.add("lines", ["a", "b"], ab);
    index.add("lines", ["c", "d"], cd);

    const count = index.run(new Set(["a"]));

    expect([ab.mock.calls.length, cd.mock.calls.length, count]).toEqual([1, 0, 1]);
  });

  it("redraws a shape once when both its ends moved", () => {
    const index = new RedrawIndex(["lines"]);
    const ab = vi.fn();
    index.add("lines", ["a", "b"], ab);

    index.run(new Set(["a", "b"]));

    expect(ab).toHaveBeenCalledTimes(1);
  });

  it("redraws group by group, in the order the groups were named", () => {
    const index = new RedrawIndex(["tiles", "lines"]);
    const order: string[] = [];
    index.add("lines", ["a"], () => order.push("line"));
    index.add("tiles", ["a"], () => order.push("tile"));

    index.run(new Set(["a"]));

    expect(order).toEqual(["tile", "line"]);
  });

  it("forgets a group's shapes when it is drawn again", () => {
    const index = new RedrawIndex(["lines", "tiles"]);
    const line = vi.fn();
    const tile = vi.fn();
    index.add("lines", ["a"], line);
    index.add("tiles", ["a"], tile);

    index.clear("lines");
    index.run(new Set(["a"]));

    expect([line.mock.calls.length, tile.mock.calls.length]).toEqual([0, 1]);
  });

  it("refuses a group it was not given", () => {
    expect(() => new RedrawIndex(["lines"]).add("frames", ["a"], vi.fn())).toThrow("No redraw group frames");
  });
});
