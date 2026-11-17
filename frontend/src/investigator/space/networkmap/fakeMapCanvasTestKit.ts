// A stand-in for the network map's d3 canvas, a boundary in component tests: it records every call
// the view makes, and plays a person's gestures back to the view. It is kept apart from mapTestKit so
// a vi.mock factory can load it without loading the view, which imports the mocked canvas.
//
//   vi.mock("@shared/map/NetworkCanvas", async () => ({ NetworkCanvas: (await import("./networkmap/fakeMapCanvasTestKit")).FakeMapCanvas }));
//   const canvas = await drawnCanvas();
//   canvas.rightClick(node);
import { act, waitFor } from "@testing-library/react";
import { expect } from "vitest";
import type { CanvasOptions, ClickedLine, MenuPoint, NodePosition, TileRef } from "@shared/map/NetworkCanvas";
import type { MapNode } from "@shared/types";
import { nth } from "../../../test/render";

/** The map canvas as a boundary: records every call, and plays the person's gestures back to the view. */
export class FakeMapCanvas {
  static readonly instances: FakeMapCanvas[] = [];
  readonly calls: { method: string; args: unknown[] }[] = [];

  constructor(
    _host: HTMLElement,
    readonly opts: CanvasOptions = {},
  ) {
    FakeMapCanvas.instances.push(this);
    return new Proxy(this, {
      // not a promise: `then` stays undefined, so awaiting the canvas gives the canvas
      get: (t, k): unknown =>
        k in t || k === "then" || typeof k === "symbol"
          ? Reflect.get(t, k)
          : (...args: unknown[]) => {
              t.calls.push({ method: k, args });
              return k === "animateEdge" ? Promise.resolve() : undefined;
            },
    });
  }

  /** The arguments of each call to `method`, in order. */
  called(method: string): unknown[][] {
    return this.calls.filter((c) => c.method === method).map((c) => c.args);
  }

  click(node: MapNode, shiftKey = false): void {
    act(() => this.opts.onNodeClick?.(node, new MouseEvent("click", { shiftKey })));
  }

  rightClick(node: MapNode): void {
    act(() => this.opts.onNodeContext?.(node, new MouseEvent("contextmenu", { clientX: 40, clientY: 40 })));
  }

  dragEnd(moved: NodePosition[]): void {
    act(() => this.opts.onNodeDragEnd?.(moved));
  }

  clickLine(line: ClickedLine): void {
    act(() => this.opts.onLineClick?.(line, new MouseEvent("click")));
  }

  clickBackground(): void {
    act(() => this.opts.onBackgroundClick?.());
  }

  /** A right-click on a subnet tile's label strip, border or summary (or Enter on its strip), at `at`. */
  tileMenu(tile: TileRef, at: MenuPoint = { clientX: 40, clientY: 40 }): void {
    act(() => this.opts.onTileMenu?.(tile, at));
  }

  /** The tile's collapse button, or a click on its summary. */
  toggleTile(tile: TileRef): void {
    act(() => this.opts.onTileToggle?.(tile));
  }
}

/** The canvas the map view made last, once it has drawn the map. */
export async function drawnCanvas(): Promise<FakeMapCanvas> {
  await waitFor(() => expect(nth(FakeMapCanvas.instances, -1).called("setData").length).toBeGreaterThan(0));
  return nth(FakeMapCanvas.instances, -1);
}
