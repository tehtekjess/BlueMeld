import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/dom";
import { elapsed, fmtUtc } from "../shared/format";
import type { Keyframes } from "../shared/types";
import replay from "../test/fixtures/api/workspace-replay.json";
import versionReplay from "../test/fixtures/api/intel-version-replay.json";
import { removeWindowListenersAfterEach } from "../shared/replay/replayTestKit";

// The map is a boundary here: a fake that records what it is asked to draw.
vi.mock("../shared/map/NetworkCanvas", async () => ({
  NetworkCanvas: (await import("../shared/replay/replayTestKit")).FakeCanvas,
}));

/** The page the backend writes: the root with its data attributes, and the keyframes as JSON. */
function exportedPage(kf: unknown, attrs = 'data-tlp="AMBER" data-title="Report" data-version="1" data-org="Org"') {
  document.body.innerHTML = `<div id="bluemeld-replay" ${attrs}></div><script id="bluemeld-keyframes" type="application/json"></script>`;
  document.getElementById("bluemeld-keyframes")!.textContent = JSON.stringify(kf);
}

/** Load the bundle afresh, as opening the file does. */
const boot = () => import("./main");
const clock = () => document.querySelector(".sr-clock")!;

removeWindowListenersAfterEach();

beforeEach(() => vi.resetModules());

afterEach(() => {
  document.body.replaceChildren();
  document.head.replaceChildren();
});

describe("standalone exported replay", () => {
  it("formats times like the in-app player and ignores keys typed into its controls (regression)", async () => {
    const kf = structuredClone(replay) as unknown as Keyframes;
    const last = kf.steps[kf.steps.length - 1]!;
    last.card.precision = "hour";
    last.elapsed_s = 3600 * 3 + 60 * 42 + 7;
    exportedPage(kf);
    await boot();
    const play = document.querySelector<HTMLButtonElement>('button[aria-label="Play"]')!;

    // a key typed into the speed select does not drive the player
    const speed = document.querySelector<HTMLSelectElement>('select[aria-label="Speed"]')!;
    speed.focus();
    speed.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    speed.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
    expect(clock().textContent).toContain(`Step 0 of ${kf.steps.length}`);
    expect(play.textContent).toBe("▶");

    // the same key on the page does
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    expect(clock().textContent).toContain(`Step ${kf.steps.length} of ${kf.steps.length}`);
    expect(clock().textContent).toContain(fmtUtc(last.t, "hour")); // "…14:00Z", as in the app
    expect(clock().textContent).toContain(elapsed(last.elapsed_s)); // "T+3h 42m"
    expect(fmtUtc(last.t, "hour")).toMatch(/:00Z$/);
  });

  it("styles itself and opens on the ready card", async () => {
    exportedPage(replay);

    await boot();

    expect(document.head.querySelector("style")).not.toBeNull(); // the styles are inlined (empty under test)
    expect(screen.getByText(`${replay.steps.length} steps`)).toBeInTheDocument();
    expect(screen.getByRole("slider", { name: "Scrub" })).toHaveValue("0");
  });

  it("shows on its buttons whether it is playing, looping and pausing on each step", async () => {
    exportedPage(replay);
    await boot();

    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    fireEvent.click(screen.getByRole("button", { name: "Loop" }));
    fireEvent.click(screen.getByRole("button", { name: "Pause each" }));

    expect(screen.getByRole("button", { name: "Play" })).toHaveTextContent("❚❚");
    expect(screen.getByRole("button", { name: "Loop" })).toHaveClass("on");
    expect(screen.getByRole("button", { name: "Pause each" })).toHaveClass("on");
  });

  it("moves the slider and the card with the step", async () => {
    exportedPage(replay);
    await boot();

    fireEvent.click(screen.getByRole("button", { name: "Last" }));

    expect(screen.getByRole("slider", { name: "Scrub" })).toHaveValue("1000");
    expect(screen.getByText(replay.steps[replay.steps.length - 1]!.card.title)).toBeInTheDocument();
  });

  it("stamps the keyframes' TLP when the page carries none", async () => {
    exportedPage(versionReplay, 'data-title="Report" data-version="2"');

    await boot();

    expect(screen.getByText(`TLP:${versionReplay.tlp}`)).toBeInTheDocument();
  });

  it("stamps an empty TLP when neither the page nor the keyframes carry one", async () => {
    exportedPage(replay, 'data-title="Report"');

    await boot();

    expect(document.querySelector(".sr-tlp")).toHaveTextContent(/^TLP:$/);
  });

  it.each([
    ["the player's root", '<script id="bluemeld-keyframes" type="application/json">{}</script>'],
    ["the keyframes", '<div id="bluemeld-replay"></div>'],
  ])("does nothing on a page without %s", async (_name, html) => {
    document.body.innerHTML = html;

    await boot();

    expect(document.head.querySelector("style")).toBeNull();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("waits for the page to finish loading before it starts", async () => {
    vi.spyOn(document, "readyState", "get").mockReturnValue("loading");
    exportedPage(replay);
    await boot();
    expect(screen.queryByRole("button", { name: "Play" })).not.toBeInTheDocument();

    document.dispatchEvent(new Event("DOMContentLoaded"));

    expect(screen.getByRole("button", { name: "Play" })).toBeInTheDocument();
  });
});
