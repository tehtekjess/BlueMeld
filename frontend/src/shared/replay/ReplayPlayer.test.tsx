import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import type { Keyframes } from "../types";
import versionReplay from "../../test/fixtures/api/intel-version-replay.json";
import { Modal } from "../ui/Modal";
import { ReplayPlayer, type ReplayPlayerProps } from "./ReplayPlayer";
import { FakeCanvas, workspaceKeyframes } from "./replayTestKit";

// The map is a boundary here: a fake that records what it is asked to draw.
vi.mock("../map/NetworkCanvas", async () => ({ NetworkCanvas: (await import("./replayTestKit")).FakeCanvas }));

const kf = workspaceKeyframes();
const total = kf.steps.length;
const step = (n: number) => kf.steps[n - 1]!;
const playButton = (region: HTMLElement) => within(region).getByRole("button", { name: /^(Play|Pause)$/ });
/** The step counter, e.g. "Step 3 of 15". */
const counter = (n: number, of = total) => screen.getByText((_, el) => el?.textContent === `Step ${n} of ${of}`);
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const press = (key: string) => fireEvent.keyDown(window, { key });
/** Let time pass on the fake clock. */
const tick = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });

function setup(props: Partial<ReplayPlayerProps> = {}) {
  const r = render(<ReplayPlayer keyframes={kf} title="Replay" {...props} />);
  const root = r.container.querySelector<HTMLDivElement>(".rp")!;
  return { ...r, root, canvas: FakeCanvas.last() };
}

afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(HTMLElement.prototype, "requestFullscreen");
  Reflect.deleteProperty(document, "fullscreenElement");
  Reflect.deleteProperty(document, "exitFullscreen");
});

describe("replay player: the picture", () => {
  it("draws the replay's map and says how many steps it has before playing", () => {
    const { canvas } = setup({ bandTitles: { red: "Adversary" } });

    expect(counter(0)).toBeInTheDocument();
    expect(screen.getByText("Ready")).toBeInTheDocument();
    expect(screen.getByText(`${total} steps`)).toBeInTheDocument();
    expect(canvas.options).toMatchObject({ bandTitles: { red: "Adversary" }, draggable: false });
    expect(canvas.called("setData")).toHaveLength(1);
  });

  it("shows the title, the subtitle and a draft's watermark", () => {
    setup({ title: "Finance breach", subtitle: "Blue team 1" });

    expect(screen.getByText("Finance breach")).toBeInTheDocument();
    expect(screen.getByText("Blue team 1")).toBeInTheDocument();
    expect(screen.getByText("DRAFT REPLAY")).toBeInTheDocument();
  });

  it("stamps an accepted replay with its TLP and no watermark", () => {
    render(<ReplayPlayer keyframes={versionReplay as unknown as Keyframes} />);

    expect(screen.getByText(`TLP:${versionReplay.tlp}`)).toBeInTheDocument();
    expect(screen.queryByText("DRAFT REPLAY")).not.toBeInTheDocument();
    expect(screen.getByText("1 step")).toBeInTheDocument();
  });

  it("zooms the map in and out", () => {
    const { canvas } = setup();

    click("Zoom in");
    click("Zoom out");

    expect(canvas.called("zoomBy")).toEqual([[1.3], [1 / 1.3]]);
  });

  it("fits everything on the map, then follows the action again", () => {
    const { canvas } = setup();
    click("Step forward");

    click("Toggle fit all");
    expect(canvas.lastCall("fit")).toEqual([null, true]);
    expect(screen.getByRole("button", { name: "Toggle fit all" })).toHaveAttribute("title", "Follow the action");
    click("Toggle fit all");

    expect(canvas.lastCall("fit")).toEqual([step(1).camera.fit, true]);
    expect(screen.getByRole("button", { name: "Toggle fit all" })).toHaveAttribute("title", "Fit everything");
  });

  it("moves the description card under the map and back", () => {
    const { root } = setup();

    fireEvent.click(screen.getByTitle("Move the description card"));
    expect(root).toHaveClass("rp-card-bottom");
    fireEvent.click(screen.getByTitle("Move the description card"));

    expect(root).toHaveClass("rp-card-right");
  });

  it("closes from its close button, and has none without onClose", () => {
    const onClose = vi.fn();
    const { unmount } = setup({ onClose });
    click("Close replay");
    expect(onClose).toHaveBeenCalledTimes(1);
    unmount();

    setup();

    expect(screen.queryByRole("button", { name: "Close replay" })).not.toBeInTheDocument();
  });

  it("puts the map away when it closes", () => {
    const { unmount, canvas } = setup();

    unmount();

    expect(canvas.called("destroy")).toHaveLength(1);
  });
});

describe("replay player: the transport bar", () => {
  it("steps forward and shows the step on the card", () => {
    setup();

    click("Step forward");

    expect(counter(1)).toBeInTheDocument();
    expect(screen.getByText(step(1).card.title)).toBeInTheDocument();
    expect(screen.getByText(step(1).card.management_text)).toBeInTheDocument();
  });

  it("steps back to the start", () => {
    setup();
    click("Step forward");

    click("Step back");

    expect(counter(0)).toBeInTheDocument();
    expect(screen.getByText("Ready")).toBeInTheDocument();
  });

  it("jumps to the last step and goes no further", () => {
    setup();
    click("Last step");

    click("Step forward");

    expect(counter(total)).toBeInTheDocument();
    expect(screen.getByText(step(total).card.title)).toBeInTheDocument();
  });

  it("jumps back to the first step", () => {
    setup();
    click("Last step");

    click("First step");

    expect(counter(0)).toBeInTheDocument();
  });

  it("scrubs to the nearest step", () => {
    setup();
    const slider = screen.getByRole("slider", { name: "Scrub through steps" });

    fireEvent.change(slider, { target: { value: "1000" } });
    expect(counter(total)).toBeInTheDocument();
    fireEvent.change(slider, { target: { value: "0" } });

    expect(counter(1)).toBeInTheDocument();
  });

  it("jumps to a step from its tick on the scrubber", () => {
    const { container } = setup();
    // The ticks are a mouse shortcut beside the slider, hidden from assistive technology.
    const ticks = container.querySelectorAll<HTMLElement>(".rp-tick");
    expect(ticks).toHaveLength(total);

    fireEvent.click(ticks[2]!);

    expect(counter(3)).toBeInTheDocument();
    expect(ticks[0]).toHaveClass("first", "done");
    expect(ticks[3]).not.toHaveClass("done");
  });

  it("jumps to the first red-to-blue contact", () => {
    setup();
    click("Last step");

    click("First contact");

    expect(counter(kf.first_contact_step!)).toBeInTheDocument();
  });

  it("has no first-contact button when the replay has none", () => {
    render(<ReplayPlayer keyframes={versionReplay as unknown as Keyframes} />);

    expect(screen.queryByRole("button", { name: "First contact" })).not.toBeInTheDocument();
  });

  it("places the slider by time in time mode", () => {
    setup();
    click("Step forward");
    click("Step forward");
    const slider = screen.getByRole("slider", { name: "Scrub through steps" });
    expect(slider).toHaveValue(String(Math.round((1 / (total - 1)) * 1000)));

    fireEvent.click(screen.getByTitle("Time-proportional slider"));

    expect(screen.getByTitle("Time-proportional slider")).toHaveAttribute("aria-pressed", "true");
    expect(slider).toHaveValue(String(Math.round((step(2).elapsed_s! / kf.total_elapsed_s!) * 1000)));
  });

  it.each(["Loop", "Pause on each step (narrated briefings)", "Time-proportional slider"])(
    "turns %s on and off",
    (title) => {
      setup();

      fireEvent.click(screen.getByTitle(title));
      expect(screen.getByTitle(title)).toHaveAttribute("aria-pressed", "true");
      fireEvent.click(screen.getByTitle(title));

      expect(screen.getByTitle(title)).toHaveAttribute("aria-pressed", "false");
    },
  );
});

describe("replay player: playing", () => {
  it("plays from the start and stops on the last step", () => {
    vi.useFakeTimers();
    const { root } = setup();
    click("Last step");
    click("Step back");

    click("Play");
    expect(playButton(root)).toHaveAccessibleName("Pause");
    tick(2500);

    expect(counter(total)).toBeInTheDocument();
    expect(playButton(root)).toHaveAccessibleName("Play");
  });

  it("shows the first step soon after play", () => {
    vi.useFakeTimers();
    setup();

    click("Play");
    tick(150);

    expect(counter(1)).toBeInTheDocument();
  });

  it("plays faster at fast speed", () => {
    vi.useFakeTimers();
    setup();
    fireEvent.change(screen.getByRole("combobox", { name: "Speed" }), { target: { value: "fast" } });

    click("Play");
    tick(150 + 1200);

    expect(counter(2)).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Speed" })).toHaveValue("fast");
  });

  it("stops after each step when asked to", () => {
    vi.useFakeTimers();
    const { root } = setup();
    fireEvent.click(screen.getByTitle("Pause on each step (narrated briefings)"));

    click("Play");
    tick(150);

    expect(counter(1)).toBeInTheDocument();
    expect(playButton(root)).toHaveAccessibleName("Play");
  });

  it("starts by itself with autoplay", () => {
    vi.useFakeTimers();
    const { root } = setup({ autoPlay: true });
    expect(playButton(root)).toHaveAccessibleName("Play");

    tick(400);

    expect(playButton(root)).toHaveAccessibleName("Pause");
  });

  it("does not start playing on a closed map when closed before autoplay (regression: it played on after closing)", () => {
    vi.useFakeTimers();
    const { canvas, unmount } = setup({ autoPlay: true });
    tick(100);

    unmount();
    tick(400 + 150 + 2500);

    expect(canvas.calls.at(-1)?.method).toBe("destroy");
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("replay player: the keyboard", () => {
  it.each<[string, string, number]>([
    ["First step", "ArrowRight", 1],
    ["Last step", "ArrowLeft", total - 1],
    ["Last step", "Home", 0],
    ["First step", "End", total],
    ["First step", "x", 0],
  ])("from the %s button's place, %s goes to step %i", (start, key, expected) => {
    setup();
    click(start);

    press(key);

    expect(counter(expected)).toBeInTheDocument();
  });

  it("plays and pauses on space", () => {
    const { root } = setup();

    press(" ");
    expect(playButton(root)).toHaveAccessibleName("Pause");
    press(" ");

    expect(playButton(root)).toHaveAccessibleName("Play");
  });

  it("ignores keys typed into its own controls", () => {
    setup();

    fireEvent.keyDown(screen.getByRole("combobox", { name: "Speed" }), { key: "End" });

    expect(counter(0)).toBeInTheDocument();
  });

  it("ignores keys while a dialog covers it", () => {
    render(
      <>
        <ReplayPlayer keyframes={kf} />
        <Modal title="On top" onClose={() => undefined}>
          a dialog
        </Modal>
      </>,
    );

    press("End");

    expect(counter(0)).toBeInTheDocument();
  });

  it("lets only the player opened last answer the keyboard (regression: the inline and full-screen players both played)", () => {
    function ActorPage() {
      const [full, setFull] = useState(false);
      return (
        <>
          <section aria-label="inline">
            <ReplayPlayer keyframes={kf} title="Inline" />
          </section>
          <button onClick={() => setFull(true)}>Full screen</button>
          {full && (
            <section aria-label="full screen">
              <ReplayPlayer keyframes={kf} title="Full screen" onClose={() => setFull(false)} />
            </section>
          )}
        </>
      );
    }
    render(<ActorPage />);
    const inline = screen.getByRole("region", { name: "inline" });
    fireEvent.click(screen.getByRole("button", { name: "Full screen" }));
    const full = screen.getByRole("region", { name: "full screen" });
    fireEvent.keyDown(window, { key: " " });
    expect(playButton(full)).toHaveAccessibleName("Pause");
    expect(playButton(inline)).toHaveAccessibleName("Play");
    // Escape closes the full-screen player; then the inline one answers again
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("region", { name: "full screen" })).not.toBeInTheDocument();
    fireEvent.keyDown(window, { key: " " });
    expect(playButton(inline)).toHaveAccessibleName("Pause");
  });

  it("leaves Escape to a dialog opened over the player", () => {
    const onClose = vi.fn();
    function Page() {
      const [dialog, setDialog] = useState(true);
      return (
        <>
          <ReplayPlayer keyframes={kf} title="Replay" onClose={onClose} />
          {dialog && (
            <Modal title="On top" onClose={() => setDialog(false)}>
              a dialog
            </Modal>
          )}
        </>
      );
    }
    render(<Page />);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByText("a dialog")).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("replay player: presentation mode", () => {
  it("does nothing on F where the browser has no full screen", () => {
    setup({ onClose: vi.fn() });

    press("f");

    expect(screen.getByRole("button", { name: "Close replay" })).toBeInTheDocument();
  });

  it("uses its own presentation styling when the browser refuses full screen, and F leaves it", async () => {
    const requestFullscreen = vi.fn(() => Promise.reject(new Error("Not allowed")));
    Object.defineProperty(HTMLElement.prototype, "requestFullscreen", { value: requestFullscreen, configurable: true });
    const { root } = setup({ onClose: vi.fn() });

    press("F");
    await vi.waitFor(() => expect(root).toHaveClass("rp-present"));
    expect(screen.queryByRole("button", { name: "Close replay" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByTitle("Presentation mode (F)"));

    await vi.waitFor(() => expect(root).not.toHaveClass("rp-present"));
    expect(requestFullscreen).toHaveBeenCalledTimes(2);
  });

  it("goes full screen, refits the map, and leaves Escape to the browser", async () => {
    const onClose = vi.fn();
    const { root, canvas } = setup({ onClose });
    Object.defineProperty(document, "fullscreenElement", { value: root, configurable: true });
    canvas.reset();

    act(() => {
      document.dispatchEvent(new Event("fullscreenchange"));
    });
    press("Escape");

    expect(root).toHaveClass("rp-present");
    expect(onClose).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(canvas.lastCall("fit")).toEqual([null, false]));
  });

  it("leaves full screen on F", () => {
    const exitFullscreen = vi.fn(() => Promise.resolve());
    const { root } = setup();
    Object.defineProperty(document, "fullscreenElement", { value: root, configurable: true });
    Object.defineProperty(document, "exitFullscreen", { value: exitFullscreen, configurable: true });

    press("f");

    expect(exitFullscreen).toHaveBeenCalledTimes(1);
  });
});
