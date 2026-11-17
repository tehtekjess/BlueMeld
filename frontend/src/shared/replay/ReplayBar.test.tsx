import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { Step } from "../types";
import { ReplayBar, type ReplayBarProps } from "./ReplayBar";
import { workspaceKeyframes } from "./replayTestKit";

const kf = workspaceKeyframes();
const first = kf.steps[0]!;

function show(props: Partial<ReplayBarProps> = {}) {
  const onCardPos = vi.fn();
  const onTogglePresent = vi.fn();
  render(
    <ReplayBar
      eng={null}
      state={null}
      step={null}
      total={kf.steps.length}
      firstContact={null}
      ticks={[]}
      cardPos="right"
      onCardPos={onCardPos}
      present={false}
      onTogglePresent={onTogglePresent}
      {...props}
    />,
  );
  return { onCardPos, onTogglePresent };
}

/** The clock beside the step counter: the step's time and the time since the first step. */
const clock = () => screen.getByText((_, el) => el?.classList.contains("rp-time") ?? false);

describe("replay bar", () => {
  it("shows no time before the first step", () => {
    show();

    expect(clock()).toHaveTextContent(/^—$/);
  });

  it("shows the step's time and how long after the first step it was", () => {
    const step: Step = { ...first, t: "2026-09-21T16:05:02Z", elapsed_s: 3600 * 2 + 60 * 6 + 22 };

    show({ step });

    expect(clock()).toHaveTextContent("2026-09-21 16:05:02ZT+2h 6m");
  });

  it("shows no elapsed time when it is unknown", () => {
    show({ step: { ...first, t: null, elapsed_s: null } });

    expect(clock()).toHaveTextContent(/^—$/);
  });

  it("does nothing until the map is drawn", () => {
    show();

    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    fireEvent.click(screen.getByRole("button", { name: "Step forward" }));
    fireEvent.change(screen.getByRole("slider", { name: "Scrub through steps" }), { target: { value: "500" } });

    expect(screen.getByRole("button", { name: "Play" })).toBeInTheDocument();
    expect(screen.getByRole("slider", { name: "Scrub through steps" })).toHaveValue("0");
  });

  it.each<[ReplayBarProps["cardPos"], ReplayBarProps["cardPos"]]>([
    ["right", "bottom"],
    ["bottom", "right"],
  ])("moves the card from the %s to the %s", (from, to) => {
    const { onCardPos } = show({ cardPos: from });

    fireEvent.click(screen.getByTitle("Move the description card"));

    expect(onCardPos).toHaveBeenCalledWith(to);
  });

  it.each([false, true])("toggles presentation mode (presenting: %s)", (present) => {
    const { onTogglePresent } = show({ present });

    fireEvent.click(screen.getByTitle("Presentation mode (F)"));

    expect(onTogglePresent).toHaveBeenCalledTimes(1);
  });
});
