import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MoveButtons } from "./MoveButtons";

function open(up: boolean, down: boolean) {
  const onMove = vi.fn();
  render(
    <>
      <p id="what">The first row</p>
      <MoveButtons up={up} down={down} onMove={onMove} describedBy="what" />
    </>,
  );
  return onMove;
}

const button = (name: string) => screen.getByRole("button", { name });

describe("Move up and Move down", () => {
  it("move what they name, up or down", async () => {
    const onMove = open(true, true);
    expect(button("Move up")).toHaveAccessibleDescription("The first row");

    await userEvent.click(button("Move up"));
    await userEvent.click(button("Move down"));

    expect(onMove.mock.calls).toEqual([[-1], [1]]);
  });

  it.each([
    { end: "top", up: false, down: true, off: "Move up", on: "Move down" },
    { end: "bottom", up: true, down: false, off: "Move down", on: "Move up" },
  ])("say at the $end that one is disabled, and it does nothing while it keeps the focus", async (c) => {
    const onMove = open(c.up, c.down);

    expect(button(c.off)).toHaveAttribute("aria-disabled", "true");
    expect(button(c.on)).not.toHaveAttribute("aria-disabled", "true");
    button(c.off).focus();
    await userEvent.keyboard("{Enter}");

    expect(onMove).not.toHaveBeenCalled();
    expect(button(c.off)).toHaveFocus();
  });
});
