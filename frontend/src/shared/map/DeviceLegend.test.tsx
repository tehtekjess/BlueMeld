import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { MapNode } from "../types";
import mapFixture from "../../test/fixtures/api/workspace-map.json";
import { DeviceLegend } from "./DeviceLegend";
import { devicesIn } from "./devices";

const nodes = mapFixture.nodes as unknown as MapNode[];
const drawnTypes = devicesIn(nodes);
const KEY_OPEN = "bluemeld.map.devicekey";
const head = () => screen.getByRole("button", { name: /Devices/ });

describe("the device key under a map", () => {
  it("lists each device type drawn, once, in catalog order", () => {
    render(<DeviceLegend nodes={nodes} strip />);

    const key = screen.getByLabelText("Device key");
    expect(within(key).getByText("Devices")).toBeInTheDocument();
    expect(
      within(key)
        .getAllByText(/\S/, { selector: ".dev-strip-item" })
        .map((i) => i.textContent.trim()),
    ).toEqual(drawnTypes.map((d) => d.label));
  });

  it("is left out for a map with no systems", () => {
    const { container } = render(<DeviceLegend nodes={[]} strip />);

    expect(container).toBeEmptyDOMElement();
  });
});

describe("the device key over a map", () => {
  it("is open at first, counting the types drawn", () => {
    render(<DeviceLegend nodes={nodes} />);

    expect(head()).toHaveAttribute("aria-expanded", "true");
    expect(head()).toHaveTextContent(String(drawnTypes.length));
    expect(screen.getAllByRole("listitem")).toHaveLength(drawnTypes.length);
  });

  it("folds away and remembers that in this browser", async () => {
    render(<DeviceLegend nodes={nodes} />);

    await userEvent.click(head());

    expect(head()).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
    expect(localStorage.getItem(KEY_OPEN)).toBe("0");
  });

  it("opens again and remembers that", async () => {
    localStorage.setItem(KEY_OPEN, "0");
    render(<DeviceLegend nodes={nodes} />);

    await userEvent.click(head());

    expect(head()).toHaveAttribute("aria-expanded", "true");
    expect(localStorage.getItem(KEY_OPEN)).toBe("1");
  });

  it("starts folded when the viewer folded it before", () => {
    localStorage.setItem(KEY_OPEN, "0");

    render(<DeviceLegend nodes={nodes} />);

    expect(head()).toHaveAttribute("aria-expanded", "false");
  });

  it("works in a private window that cannot remember anything", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("denied", "SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("denied", "SecurityError");
    });
    render(<DeviceLegend nodes={nodes} />);
    expect(head()).toHaveAttribute("aria-expanded", "true");

    await userEvent.click(head());

    expect(head()).toHaveAttribute("aria-expanded", "false");
  });

  it("is left out for a map with no systems", () => {
    const { container } = render(<DeviceLegend nodes={[]} />);

    expect(container).toBeEmptyDOMElement();
  });
});
