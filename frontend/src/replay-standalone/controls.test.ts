import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/dom";
import { ReplayEngine } from "../shared/replay/engine";
import { FakeCanvas, removeWindowListenersAfterEach, workspaceKeyframes } from "../shared/replay/replayTestKit";
import { ignoresKey, wireControls } from "./controls";
import { buildPlayer } from "./layout";

removeWindowListenersAfterEach();

/** The engines a test made: a playing one keeps a timer, which must not fire after the test environment is gone
 * (regression: "plays on space" left one playing, and its next step failed with "window is not defined"). */
const engines: ReplayEngine[] = [];

afterEach(() => {
  for (const engine of engines.splice(0)) engine.destroy();
  document.body.replaceChildren();
  Reflect.deleteProperty(HTMLElement.prototype, "requestFullscreen");
  Reflect.deleteProperty(document, "fullscreenElement");
  Reflect.deleteProperty(document, "exitFullscreen");
});

function setup(kf = workspaceKeyframes()) {
  const root = document.createElement("div");
  document.body.append(root);
  const ui = buildPlayer(root, kf, "AMBER");
  const engine = new ReplayEngine(kf, new FakeCanvas().asCanvas());
  engines.push(engine);
  wireControls(ui, engine, root);
  return { root, ui, engine, total: kf.steps.length };
}

const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const press = (key: string, target: Element = document.body) =>
  fireEvent.keyDown(target, { key, bubbles: true, cancelable: true });

describe("standalone replay controls", () => {
  it.each<[string, number, (total: number) => number]>([
    ["Forward", 0, () => 1],
    ["Back", 2, () => 1],
    ["Last", 0, (t) => t],
    ["First", 3, () => 0],
  ])("%s moves from step %i", (button, from, to) => {
    const { engine, total } = setup();
    engine.goTo(from);

    click(button);

    expect(engine.state.index).toBe(to(total));
  });

  it.each(["Forward", "Back"])("%s stops playing", (button) => {
    const { engine } = setup();
    engine.goTo(2);
    click("Play");

    click(button);

    expect(engine.state.playing).toBe(false);
  });

  it("plays and pauses", () => {
    const { engine } = setup();

    click("Play");
    expect(engine.state.playing).toBe(true);
    click("Play");

    expect(engine.state.playing).toBe(false);
  });

  it("scrubs to the step nearest the slider", () => {
    const { ui, engine, total } = setup();

    fireEvent.input(ui.slider, { target: { value: "1000" } });

    expect(engine.state.index).toBe(total);
  });

  it("changes the speed", () => {
    const { engine } = setup();

    fireEvent.change(screen.getByRole("combobox", { name: "Speed" }), { target: { value: "slow" } });

    expect(engine.state.speed).toBe("slow");
  });

  it.each<[string, "loop" | "pauseEach"]>([
    ["Loop", "loop"],
    ["Pause each", "pauseEach"],
  ])("turns %s on and off", (button, option) => {
    const { engine } = setup();

    click(button);
    expect(engine.state[option]).toBe(true);
    click(button);

    expect(engine.state[option]).toBe(false);
  });

  it("jumps to the first red-to-blue contact", () => {
    const kf = { ...workspaceKeyframes(), first_contact_step: 4 };
    const { engine } = setup(kf);

    click("First contact");

    expect(engine.state.index).toBe(4);
  });
});

describe("standalone replay keyboard", () => {
  it.each<[string, number, (total: number) => number]>([
    ["ArrowRight", 0, () => 1],
    ["ArrowLeft", 2, () => 1],
    ["End", 0, (t) => t],
    ["Home", 3, () => 0],
    ["q", 3, () => 3],
  ])("%s from step %i", (key, from, to) => {
    const { engine, total } = setup();
    engine.goTo(from);

    press(key);

    expect(engine.state.index).toBe(to(total));
  });

  it("plays on space without scrolling the page", () => {
    const { engine } = setup();

    const scrolled = press(" ");

    expect(engine.state.playing).toBe(true);
    expect(scrolled).toBe(false);
  });

  it.each(["ArrowRight", "ArrowLeft"])("%s stops playing", (key) => {
    const { engine } = setup();
    engine.goTo(2);
    engine.play();

    press(key);

    expect(engine.state.playing).toBe(false);
  });

  it("ignores keys typed into its controls", () => {
    const { ui, engine } = setup();

    press("End", ui.speed);
    press(" ", ui.slider);

    expect(engine.state).toMatchObject({ index: 0, playing: false });
  });
});

describe("standalone replay presentation mode", () => {
  it.each(["f", "F"])("goes full screen on %s", (key) => {
    const requestFullscreen = vi.fn(() => Promise.resolve());
    Object.defineProperty(HTMLElement.prototype, "requestFullscreen", { value: requestFullscreen, configurable: true });
    const { root } = setup();

    press(key);

    expect(requestFullscreen.mock.contexts).toEqual([root]);
  });

  it("goes full screen from its button", () => {
    const requestFullscreen = vi.fn(() => Promise.resolve());
    Object.defineProperty(HTMLElement.prototype, "requestFullscreen", { value: requestFullscreen, configurable: true });
    setup();

    fireEvent.click(screen.getByTitle("Presentation mode (F)"));

    expect(requestFullscreen).toHaveBeenCalledTimes(1);
  });

  it("leaves full screen when in it", () => {
    const exitFullscreen = vi.fn(() => Promise.resolve());
    const { root } = setup();
    Object.defineProperty(document, "fullscreenElement", { value: root, configurable: true });
    Object.defineProperty(document, "exitFullscreen", { value: exitFullscreen, configurable: true });

    press("f");

    expect(exitFullscreen).toHaveBeenCalledTimes(1);
  });

  it("does nothing where the browser has no full screen", () => {
    const { engine } = setup();

    fireEvent.click(screen.getByTitle("Presentation mode (F)"));

    expect(engine.state).toMatchObject({ index: 0, playing: false });
  });
});

describe("keys the standalone player leaves alone", () => {
  /** An element as a browser has it: jsdom does not compute isContentEditable. */
  const element =
    (tag: keyof HTMLElementTagNameMap, editable = false) =>
    () => {
      const e = document.createElement(tag);
      Object.defineProperty(e, "isContentEditable", { value: editable });
      return e;
    };

  it.each<[string, () => EventTarget | null, boolean]>([
    ["a text field", element("input"), true],
    ["a text area", element("textarea"), true],
    ["a select", element("select"), true],
    ["editable text", element("div", true), true],
    ["a button", element("button"), false],
    ["the page", element("main"), false],
    ["the window", () => window, false],
    ["nothing", () => null, false],
  ])("keys in %s: ignored %s", (_name, target, ignored) => {
    expect(ignoresKey(target())).toBe(ignored);
  });
});
