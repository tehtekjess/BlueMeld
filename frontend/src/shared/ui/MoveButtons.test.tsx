import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { latestToast } from "../../test/render";
import { ToastHost } from "../toast";
import { MoveButtons } from "./MoveButtons";

function open(up: boolean, down: boolean, blocked?: string) {
  const onMove = vi.fn();
  render(
    <>
      <p id="what">The first row</p>
      <MoveButtons up={up} down={down} onMove={onMove} describedBy="what" blocked={blocked} />
      <ToastHost />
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

  it("say why nothing moves just now: to a pointer, to a screen reader, and when they are pressed", async () => {
    const onMove = open(true, true, "The list is being sorted");

    for (const name of ["Move up", "Move down"]) {
      expect(button(name)).toHaveAttribute("aria-disabled", "true");
      expect(button(name)).toHaveAttribute("title", "The list is being sorted");
      expect(button(name)).toHaveAccessibleDescription("The first row The list is being sorted");
    }
    button("Move down").focus();
    await userEvent.keyboard("{Enter}");

    expect(onMove).not.toHaveBeenCalled();
    expect(latestToast()).toHaveTextContent("The list is being sorted");
    expect(button("Move down")).toHaveFocus();
  });
});
