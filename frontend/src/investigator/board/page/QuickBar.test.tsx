import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderPage } from "../../../test/render";
import { me, recordedBoard } from "../boardTestKit";
import { abilitiesOn } from "./abilities";
import { QuickBar } from "./QuickBar";

function renderBar() {
  return renderPage(
    <QuickBar
      can={abilitiesOn(recordedBoard)}
      labels={recordedBoard.labels}
      adjacentCount={0}
      selectedCardId={null}
      onNote={vi.fn()}
      onFile={vi.fn()}
      onTag={vi.fn()}
      onReportTtp={vi.fn()}
      onModal={vi.fn()}
    />,
    { me },
  );
}

describe("Quick bar: what its words mean", () => {
  it("explains the glossary term behind a button when it takes the keyboard focus", () => {
    renderBar();
    const tag = screen.getByRole("button", { name: "Tag selection" });

    act(() => tag.focus());

    const tip = screen.getByRole("tooltip");
    expect(tip).toHaveTextContent("A value you found and tagged on the board");
    expect(tag).toHaveAttribute("aria-describedby", tip.id);
  });

  it("names the organization's Gold cell in Ask Gold's explanation", () => {
    renderBar();

    act(() => screen.getByRole("button", { name: `Ask ${recordedBoard.labels.gold}` }).focus());

    expect(screen.getByRole("tooltip")).toHaveTextContent(`Ask the ${recordedBoard.labels.gold} (G)`);
  });

  it("explains nothing for a button that is no glossary term", () => {
    renderBar();
    const note = screen.getByRole("button", { name: "Note or paste" });

    act(() => note.focus());

    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    expect(note).not.toHaveAttribute("aria-describedby");
  });

  it("closes the explanation on Escape", async () => {
    renderBar();
    act(() => screen.getByRole("button", { name: "Event" }).focus());

    await userEvent.keyboard("{Escape}");

    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("shows a hovered button's label and key in its tip, with no native title beside it", async () => {
    renderBar();
    const tag = screen.getByRole("button", { name: "Tag selection" });
    const over = new MouseEvent("pointerover", { bubbles: true });
    Object.defineProperty(over, "pointerType", { value: "mouse" }); // jsdom has no PointerEvent

    fireEvent(tag, over);

    const tip = await screen.findByRole("tooltip");
    expect(tag).not.toHaveAttribute("title");
    expect(tip).toHaveTextContent(/^Tag selection \(I\)Observable/);
  });

  it("keeps the native title on a button with no glossary term", () => {
    renderBar();

    expect(screen.getByRole("button", { name: "Note or paste" })).toHaveAttribute("title", "Note or paste (V)");
  });
});
