import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { boardNo, drag, everything, namedGroup, recordedChart, stubSvgLayout } from "./chartTestKit";
import { LinkChart } from "./LinkChart";
import { buildView } from "./model";
import { prefersReducedMotion } from "./motion";

// The viewer's system asks for less motion. motion.ts reads this once, when it loads, so the stand-in
// goes in before the imports.
vi.hoisted(() => {
  const ignore = (): void => undefined;
  window.matchMedia = (query: string): MediaQueryList => ({
    matches: query.includes("prefers-reduced-motion: reduce"),
    media: query,
    onchange: null,
    addListener: ignore,
    removeListener: ignore,
    addEventListener: ignore,
    removeEventListener: ignore,
    dispatchEvent: () => false,
  });
});

beforeAll(() => {
  stubSvgLayout();
});

afterEach(() => {
  document.body.replaceChildren();
});

const data = recordedChart();
const b1 = boardNo(data, 1);
const campaign = namedGroup(data);

function draw(collapsed: string[] = []) {
  const host = document.createElement("div");
  host.getBoundingClientRect = () => DOMRect.fromRect({ width: 800, height: 600 });
  document.body.append(host);
  const cb = {
    onSelect: vi.fn(),
    onGoTo: vi.fn(),
    onPin: vi.fn(),
    onUnpin: vi.fn(),
    onExpand: vi.fn(),
    onQuestions: vi.fn(),
  };
  const c = new LinkChart(host, cb);
  c.setView(buildView(recordedChart(), { ...everything, collapsed: new Set(collapsed) }), {}, false);
  return { c, cb };
}

const nodeOf = (label: string) => document.querySelector(`g.lc-node[aria-label^="${label}"]`)!;
const viewport = (c: LinkChart) => c.svg.querySelector(":scope > g")!;

describe("with reduced motion", () => {
  it("reads the viewer's wish for less motion", () => {
    expect(prefersReducedMotion).toBe(true);
  });

  it("moves a dragged node at once, without the simulation, and pins it there", () => {
    const { cb } = draw();

    drag(nodeOf(`Board #${b1.number}:`), { x: 10, y: 10 }, { x: 60, y: 80 });

    expect(nodeOf(`Board #${b1.number}:`).getAttribute("transform")).toBe("translate(60.0,80.0)");
    expect(cb.onPin).toHaveBeenCalledWith(b1.id, 60, 80);
  });

  it("jumps to Fit everything without animating", () => {
    const { c } = draw();
    const fitted = viewport(c).getAttribute("transform");
    c.zoomBy(2);

    c.fit(true);

    expect(viewport(c).getAttribute("transform")).toBe(fitted);
  });

  it("places the nodes of a later view at once", () => {
    const { c } = draw([campaign.id]);

    c.setView(buildView(recordedChart(), everything), {}, true);

    expect(nodeOf(`Board #${b1.number}:`).getAttribute("transform")).toMatch(/^translate\(/);
  });
});
