import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { AutoTextarea } from "./AutoTextarea";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("A textarea that grows with its text", () => {
  it("sizes again when its width changes, and not when only its height does", () => {
    let fire = (): void => undefined;
    class FakeObserver {
      constructor(cb: () => void) {
        fire = cb;
      }
      observe = vi.fn();
      disconnect = vi.fn();
    }
    vi.stubGlobal("ResizeObserver", FakeObserver);
    render(<AutoTextarea aria-label="Query" minRows={1} value="a long query" onChange={() => undefined} />);
    const el = screen.getByRole("textbox", { name: "Query" });
    let width = 400;
    let scroll = 80;
    Object.defineProperty(el, "clientWidth", { configurable: true, get: () => width });
    Object.defineProperty(el, "scrollHeight", { configurable: true, get: () => scroll });

    fire(); // wider than when it was drawn: the text needs a new height
    expect(el.style.height).toBe("82px");

    scroll = 120;
    fire(); // the same width: its own height changed, so nothing to do
    expect(el.style.height).toBe("82px");

    width = 300;
    fire(); // narrower: more lines
    expect(el.style.height).toBe("122px");
  });
});
