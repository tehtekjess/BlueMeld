import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ReplayOverlay } from "./ReplayOverlay";
import replay from "../../../test/fixtures/api/investigation-replay.json";
import board from "../../../test/fixtures/api/investigation.json";
import type { Keyframes } from "@shared/types";

// jsdom has no canvas: a map whose every method does nothing, and whose edge animations end at once
vi.mock("@shared/map/NetworkCanvas", () => ({
  NetworkCanvas: class {
    constructor() {
      return new Proxy(this, {
        get: (target, key): unknown => (key in target ? Reflect.get(target, key) : () => undefined),
      });
    }

    animateEdge(): Promise<void> {
      return Promise.resolve();
    }
  },
}));

const keyframes = replay as unknown as Keyframes;
const title = `#${board.investigation.number} ${board.investigation.title}`;

function renderOverlay() {
  const onClose = vi.fn();
  const out = render(<ReplayOverlay keyframes={keyframes} title={title} subtitle="Draft replay" onClose={onClose} />);
  return { ...out, onClose };
}

describe("Draft replay overlay", () => {
  it("plays the board's replay under its title", () => {
    renderOverlay();

    expect(screen.getByText(title)).toBeInTheDocument();
    expect(screen.getByText("Draft replay")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^(Play|Pause)$/ })).toBeInTheDocument();
  });

  it("closes on a press outside the player", () => {
    const { container, onClose } = renderOverlay();

    fireEvent.mouseDown(container.querySelector(".overlay")!);

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("stays open on a press inside the player", () => {
    const { onClose } = renderOverlay();

    fireEvent.mouseDown(screen.getByText(title));

    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes from the player's close button", async () => {
    const { onClose } = renderOverlay();

    await userEvent.click(screen.getByRole("button", { name: "Close replay" }));

    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
