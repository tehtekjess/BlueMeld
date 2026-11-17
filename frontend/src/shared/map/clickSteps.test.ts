import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent } from "@testing-library/react";
import { select } from "d3-selection";
import { zoom, zoomIdentity, type D3ZoomEvent } from "d3-zoom";
import { mouse } from "./canvasTestKit";
import { bindClickSteps, personMoves } from "./clickSteps";

const SVGNS = "http://www.w3.org/2000/svg";

/** A map: an svg with a "thing" in it (anything that does something when clicked) that records its clicks. */
function map(enabled = true) {
  const svg = document.createElementNS(SVGNS, "svg");
  const thing = document.createElementNS(SVGNS, "g");
  thing.setAttribute("class", "thing");
  svg.append(thing);
  document.body.append(svg);
  svg.getBoundingClientRect = () => DOMRect.fromRect({ x: 10, y: 20, width: 800, height: 600 });
  const zoomAt = vi.fn();
  const thingClicked = vi.fn();
  thing.addEventListener("click", thingClicked);
  bindClickSteps(svg, {
    isBackground: (t) => t instanceof Element && !t.closest(".thing"),
    enabled: () => enabled,
    step: 2,
    zoomAt,
  });
  return { svg, thing, zoomAt, thingClicked };
}

/** One click of a sequence, as a mouse makes it: press, release, click, each counting the clicks so far. */
function click(target: Element, detail: number, init: MouseEventInit = {}): void {
  const at = { clientX: 110, clientY: 70, detail, ...init };
  fireEvent.mouseDown(target, at);
  fireEvent.mouseUp(target, at);
  fireEvent.click(target, at);
}

afterEach(() => document.body.replaceChildren());

describe("zooming by clicking a map's background", () => {
  it("steps on the second click and every one after it, at the pointer, out with Shift", () => {
    const { svg, zoomAt } = map();

    [1, 2, 3, 4].forEach((n) => click(svg, n));
    click(svg, 1, { shiftKey: true });
    click(svg, 2, { shiftKey: true });

    // the pointer's place on the map: client point less the map's corner
    expect(zoomAt.mock.calls).toEqual([
      [2, [100, 50]],
      [2, [100, 50]],
      [2, [100, 50]],
      [0.5, [100, 50]],
    ]);
  });

  it("doesn't step for a sequence that began on a thing (regression: a subnet expanded, then the map zoomed)", () => {
    const { svg, thing, zoomAt } = map();

    click(thing, 1);
    click(svg, 2); // the thing changed under the pointer: the second click lands on the background

    expect(zoomAt).not.toHaveBeenCalled();
  });

  it("swallows a click that lands on a thing while a background sequence goes on, and keeps stepping", () => {
    const { svg, thing, zoomAt, thingClicked } = map();

    click(svg, 1);
    click(thing, 2); // a label that appeared under the pointer as the map zoomed

    expect(thingClicked).not.toHaveBeenCalled();
    expect(zoomAt).toHaveBeenCalledOnce();
  });

  it("leaves a single click on a thing to the thing", () => {
    const { thing, thingClicked, zoomAt } = map();

    click(thing, 1);

    expect(thingClicked).toHaveBeenCalledOnce();
    expect(zoomAt).not.toHaveBeenCalled();
  });

  it("does nothing on a map that doesn't zoom", () => {
    const { svg, zoomAt } = map(false);

    click(svg, 1);
    click(svg, 2);

    expect(zoomAt).not.toHaveBeenCalled();
  });
});

describe("telling a person's move of a map from the camera's", () => {
  /** A map that pans and zooms, noting for each move whether a person made it; `camera` moves it as a camera does. */
  function zooming() {
    const svg = document.createElementNS(SVGNS, "svg");
    document.body.append(svg);
    svg.getBoundingClientRect = () => DOMRect.fromRect({ width: 800, height: 600 });
    const behaviour = zoom<SVGSVGElement, unknown>()
      .extent([
        [0, 0],
        [800, 600],
      ])
      .clickDistance(4);
    const byPerson = personMoves(behaviour);
    const seen: boolean[] = [];
    behaviour.on("zoom", (ev: D3ZoomEvent<SVGSVGElement, unknown>) => seen.push(byPerson(ev)));
    const sel = select(svg).call(behaviour);
    return { svg, seen, camera: (k: number) => behaviour.transform(sel, zoomIdentity.scale(k)) };
  }
  const press = (svg: SVGSVGElement, at: [number, number]) => fireEvent(svg, mouse("mousedown", at));
  const moveTo = (at: [number, number]) => fireEvent(window, mouse("mousemove", at));
  const release = (at: [number, number]) => fireEvent(window, mouse("mouseup", at));

  it("the camera's own moves are not, even while a click is held (regression: tagged with the press, they stopped a step)", () => {
    const { svg, seen, camera } = zooming();

    camera(2);
    press(svg, [100, 100]);
    camera(3);
    release([100, 100]);

    expect(seen).toEqual([false, false]);
  });

  it("a hand's jitter during a click is not; a drag past the click distance is, to its end", () => {
    const { svg, seen } = zooming();

    press(svg, [100, 100]);
    moveTo([102, 101]);
    moveTo([110, 100]);
    moveTo([101, 100]); // back within the distance, but still the drag
    release([101, 100]);
    press(svg, [100, 100]); // a new press starts again
    moveTo([101, 100]);
    release([101, 100]);

    expect(seen).toEqual([false, true, true, false]);
  });

  it("a wheel is", () => {
    const { svg, seen } = zooming();

    fireEvent.wheel(svg, { deltaY: 100, clientX: 100, clientY: 100 });

    expect(seen).toEqual([true]);
  });
});
