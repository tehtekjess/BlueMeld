import { useState, type ReactElement } from "react";
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToggleButton } from "./ToggleButton";

function Toggled(): ReactElement {
  const [on, setOn] = useState(false);
  return (
    <ToggleButton on={on} onChange={setOn}>
      Mine
    </ToggleButton>
  );
}

describe("A button that stays pressed", () => {
  it("says whether it is, and is pressed and let go of by mouse and by keyboard", async () => {
    render(<Toggled />);
    const button = screen.getByRole("button", { name: "Mine" });
    expect(button).toHaveAttribute("aria-pressed", "false");

    await userEvent.click(button);
    expect(button).toHaveAttribute("aria-pressed", "true");

    await userEvent.keyboard(" ");
    expect(button).toHaveAttribute("aria-pressed", "false");
    expect(button).toHaveFocus();
  });
});
