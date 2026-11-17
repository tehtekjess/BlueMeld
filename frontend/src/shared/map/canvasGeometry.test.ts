// The map's geometry the frontend shares with the backend's layout (backend/bluemeld/environment/map_layout.py and
// map_world.py): the layout leaves room for the shapes drawn here, and the server keeps a dragged system where the map
// lets it go, so both sides use the values in map_geometry.json, a byte-identical copy of
// backend/tests/map_geometry.json (backend/tests/test_map_geometry.py checks the backend's constants and the copy).
import { describe, expect, it } from "vitest";
import { SHARE_SCALE } from "./canvasDrag";
import { DEFAULT_WORLD, DRAG, HOST_FRAME, LAYOUT_CELL, NODE, SUBNET_TILE } from "./canvasModel";
import geometry from "./map_geometry.json";

const DECIMAL = 10;

describe("the map's geometry, shared with the backend's layout", () => {
  it("has the smallest world's size and band columns", () => {
    expect(DEFAULT_WORLD).toEqual(geometry.smallest_world);
  });

  it("cuts a system's label where the layout stops making room for it", () => {
    expect(NODE.labelMaxChars).toBe(geometry.system.label_max_chars);
  });

  it("pads a subnet tile as much as the layout leaves around its systems", () => {
    const tile = geometry.subnet_tile;

    expect(SUBNET_TILE).toMatchObject({
      pad: tile.pad,
      topExtra: tile.top_extra,
      frameHeadroom: tile.frame_headroom,
      bottomExtra: tile.bottom_extra,
    });
  });

  it("writes a subnet tile's label in the room the layout leaves for it", () => {
    const tile = geometry.subnet_tile;

    expect(SUBNET_TILE).toMatchObject({
      labelDx: tile.label_dx,
      labelCharWidth: tile.label_char_width,
      labelMaxChars: tile.label_max_chars,
      labelEndPad: tile.label_end_pad,
    });
  });

  it("finds a host's guests in the cells the layout puts them in", () => {
    expect(LAYOUT_CELL).toEqual(geometry.cell);
  });

  it("draws a host frame as the layout's tests measure it", () => {
    const frame = geometry.host_frame;

    expect(HOST_FRAME).toMatchObject({
      pad: frame.pad,
      topExtra: frame.top_extra,
      bottomExtra: frame.bottom_extra,
    });
  });

  it("keeps a dragged system as far inside its column, and as precisely, as the server stores it", () => {
    expect([DRAG.bandInset, SHARE_SCALE]).toEqual([geometry.band_inset, DECIMAL ** geometry.placed_share_digits]);
  });
});
