import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { ApiError } from "@shared/api";
import { Button } from "@shared/ui/Button";
import { Modal } from "@shared/ui/Modal";
import { ReplayOverlay } from "./ReplayOverlay";
import replaySample from "../../test/fixtures/api/intel-version-replay.json";
import type { Keyframes } from "@shared/types";

// The map canvas draws on a <canvas> jsdom lacks: every method does nothing, and an edge animation
// finishes at once (as in shared/replay/ReplayPlayer.test.tsx).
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

const keyframes = replaySample as unknown as Keyframes;

/** A load that never settles, so the overlay stays on "Compiling replay…". */
const neverLoads = () => new Promise<Keyframes>(() => undefined);
/** A load that fails with `reason`. */
const failsWith = (reason: Error) => () => Promise.reject(reason);

describe("Replay overlay", () => {
  it("closes before the dialog it was opened from on Escape (defect 49)", () => {
    function BriefDialog() {
      const [open, setOpen] = useState(true);
      const [replay, setReplay] = useState(false);
      if (!open) return null;
      return (
        <Modal title="Brief v1" onClose={() => setOpen(false)}>
          <Button onClick={() => setReplay(true)}>Replay as published</Button>
          {replay && <ReplayOverlay title="SPIDER" load={neverLoads} onClose={() => setReplay(false)} />}
        </Modal>
      );
    }
    render(<BriefDialog />);
    fireEvent.click(screen.getByRole("button", { name: "Replay as published" }));
    expect(screen.getByText("Compiling replay…")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByText("Compiling replay…")).not.toBeInTheDocument();
    expect(screen.getByText("Brief v1")).toBeInTheDocument(); // the dialog under the replay stays open
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByText("Brief v1")).not.toBeInTheDocument();
  });

  it("loads the replay once, when it opens", () => {
    const load = vi.fn(neverLoads);

    const { rerender } = render(<ReplayOverlay title="SPIDER" load={load} onClose={vi.fn()} />);
    rerender(<ReplayOverlay title="SPIDER" load={load} onClose={vi.fn()} />);

    expect(load).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("dialog", { name: "Replay: SPIDER" })).toBeInTheDocument();
  });

  it.each([
    ["an API error", new ApiError(404, "Version not found"), "Version not found"],
    ["a plain error", new TypeError("Failed to fetch"), "Failed to fetch"],
    ["an error without a message, by its name", new Error(""), "Error"],
  ])("says why the replay could not load: %s", async (_kind, reason, text) => {
    const onClose = vi.fn();
    render(<ReplayOverlay title="SPIDER" load={failsWith(reason)} onClose={onClose} />);

    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.queryByText("Compiling replay…")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("says there is nothing to replay when the document has no steps", async () => {
    const onClose = vi.fn();
    render(
      <ReplayOverlay title="SPIDER" load={() => Promise.resolve({ ...keyframes, steps: [] })} onClose={onClose} />,
    );

    expect(await screen.findByText("No events to replay yet.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("plays the replay with its title and subtitle, and the player's Close ends it", async () => {
    const onClose = vi.fn();
    render(
      <ReplayOverlay
        title="BLUE1-T4 SMB"
        subtitle="As Management sees it"
        load={() => Promise.resolve(keyframes)}
        onClose={onClose}
      />,
    );

    expect(await screen.findByText("As Management sees it")).toBeInTheDocument();
    expect(screen.getByText("BLUE1-T4 SMB")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^(Play|Pause)$/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close replay" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes on a click on the backdrop, not on one inside the player", () => {
    const onClose = vi.fn();
    render(<ReplayOverlay title="SPIDER" load={neverLoads} onClose={onClose} />);
    const box = screen.getByRole("dialog", { name: "Replay: SPIDER" });

    fireEvent.mouseDown(box);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.mouseDown(box.parentElement!);

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  describe("in presentation mode", () => {
    afterEach(() => {
      Reflect.deleteProperty(document, "fullscreenElement");
    });

    it("stays open on Escape while a player is full screen", () => {
      const onClose = vi.fn();
      render(<ReplayOverlay title="SPIDER" load={neverLoads} onClose={onClose} />);
      Object.defineProperty(document, "fullscreenElement", { value: document.body, configurable: true });

      fireEvent.keyDown(window, { key: "Escape" });

      expect(onClose).not.toHaveBeenCalled();
    });
  });
});
