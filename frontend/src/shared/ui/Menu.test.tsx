import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { useState, type ReactElement } from "react";
import userEvent from "@testing-library/user-event";
import { useHotkeys } from "./hotkeys";
import { Menu, type MenuPlacement } from "./Menu";
import { Modal } from "./Modal";
import { TIP_MARGIN_PX } from "./tipPlacement";

interface ActionsProps {
  onChoose?: (item: string) => void;
  placement?: MenuPlacement;
}

/** A menu with two items; choosing one records it and closes the menu. */
function Actions({ onChoose = vi.fn(), placement }: ActionsProps): ReactElement {
  return (
    <Menu trigger={(open) => <button onClick={open}>Actions</button>} placement={placement}>
      {(close) => (
        <>
          <button
            onClick={() => {
              onChoose("Rename");
              close();
            }}
          >
            Rename
          </button>
          <span>Not a button</span>
        </>
      )}
    </Menu>
  );
}

const trigger = () => screen.getByRole("button", { name: "Actions" });
const item = () => screen.queryByRole("button", { name: "Rename" });

describe("Menu", () => {
  it("opens on its trigger and closes on a second click", () => {
    render(<Actions />);

    fireEvent.click(trigger());
    expect(item()).toBeInTheDocument();
    fireEvent.click(trigger());

    expect(item()).not.toBeInTheDocument();
  });

  it("closes on Escape", () => {
    render(<Actions />);
    fireEvent.click(trigger());

    fireEvent.keyDown(item()!, { key: "Escape" });

    expect(item()).not.toBeInTheDocument();
  });

  it("gives the focus back to its trigger when Escape closes it from an item (regression: the focus fell to the page)", () => {
    render(<Actions />);
    fireEvent.click(trigger());
    item()!.focus();

    fireEvent.keyDown(item()!, { key: "Escape" });

    expect(item()).not.toBeInTheDocument();
    expect(trigger()).toHaveFocus();
  });

  it("closes on a press outside it", () => {
    render(
      <>
        <Actions />
        <p>Elsewhere</p>
      </>,
    );
    fireEvent.click(trigger());

    fireEvent.mouseDown(screen.getByText("Elsewhere"));

    expect(item()).not.toBeInTheDocument();
  });

  it("stays open on a press inside it", () => {
    render(<Actions />);
    fireEvent.click(trigger());

    fireEvent.mouseDown(screen.getByText("Not a button"));

    expect(item()).toBeInTheDocument();
  });

  it("closes when the focus leaves it for something else, and not when it moves inside it", async () => {
    render(
      <>
        <Actions />
        <button>Next</button>
      </>,
    );
    trigger().focus();
    await userEvent.keyboard("{Enter}");

    await userEvent.tab();
    expect(item()).toHaveFocus();
    await userEvent.tab({ shift: true });
    expect(trigger()).toHaveFocus();
    expect(item()).toBeInTheDocument();
    await userEvent.tab();
    await userEvent.tab();

    expect(screen.getByRole("button", { name: "Next" })).toHaveFocus();
    expect(item()).not.toBeInTheDocument();
  });

  it("runs an item and closes", () => {
    const onChoose = vi.fn();
    render(<Actions onChoose={onChoose} />);
    fireEvent.click(trigger());

    fireEvent.click(item()!);

    expect(onChoose).toHaveBeenCalledWith("Rename");
    expect(item()).not.toBeInTheDocument();
  });

  it("closes only itself on Escape, not the dialog it is in (regression: one Escape closed both)", () => {
    function InDialog(): ReactElement {
      const [dialog, setDialog] = useState(true);
      return dialog ? (
        <Modal title="Details" onClose={() => setDialog(false)}>
          <Actions />
        </Modal>
      ) : (
        <p>No dialog</p>
      );
    }
    render(<InDialog />);
    fireEvent.click(trigger());

    fireEvent.keyDown(item()!, { key: "Escape" });

    expect(item()).not.toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("keeps Escape from the page's own shortcuts while it is open (regression: Escape also cleared the board)", () => {
    const pageEscape = vi.fn();
    function Page(): ReactElement {
      useHotkeys({ Escape: pageEscape });
      return <Actions />;
    }
    render(<Page />);
    fireEvent.click(trigger());

    fireEvent.keyDown(item()!, { key: "Escape" });

    expect(item()).not.toBeInTheDocument();
    expect(pageEscape).not.toHaveBeenCalled();
  });
});

describe("Menu: placed fixed, for a trigger in a container that clips", () => {
  /** The open menu's panel. */
  const panel = () => item()!.closest(".menu")!;

  it("opens anchored under its trigger by default", () => {
    render(<Actions />);

    fireEvent.click(trigger());

    expect(panel()).not.toHaveClass("menu-fixed");
    expect(panel()).toHaveStyle({ top: "calc(100% + 4px)" });
  });

  it("moves sideways where it would run off the window, as far each time it opens", () => {
    vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(700);
    // jsdom lays nothing out: a menu 300 px wide, whose trigger is 500 px in
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return new DOMRect(500 + (parseFloat(this.style.left) || 0), 0, 300, 50);
    });
    render(<Actions />);

    const inside = { left: `${700 - TIP_MARGIN_PX - 800}px` };

    fireEvent.click(trigger());
    expect(panel()).toHaveStyle(inside);
    fireEvent.click(trigger());
    fireEvent.click(trigger());

    expect(panel()).toHaveStyle(inside);
  });

  /** A scroll of the page that moves the trigger `by` pixels up (jsdom lays nothing out, so its box is set). */
  function scrollTriggerBy(by: number): void {
    const wrapper = trigger().parentElement!;
    const box = wrapper.getBoundingClientRect();
    vi.spyOn(wrapper, "getBoundingClientRect").mockReturnValue(new DOMRect(box.x, box.y - by, box.width, box.height));
    fireEvent.scroll(document.body);
  }

  it("opens fixed, placed from its trigger inside the viewport", () => {
    render(<Actions placement="fixed" />);

    fireEvent.click(trigger());

    expect(panel()).toHaveClass("menu-fixed");
    expect(panel()).toHaveStyle({ left: `${TIP_MARGIN_PX}px`, top: `${TIP_MARGIN_PX}px` });
  });

  it("keeps its items next to the trigger, so Tab reaches them", async () => {
    render(<Actions placement="fixed" />);
    await userEvent.click(trigger());

    await userEvent.tab();

    expect(item()).toHaveFocus();
  });

  it.each([
    ["a scroll in any pane that moves the trigger", () => scrollTriggerBy(40)],
    ["a resize", () => fireEvent(window, new Event("resize"))],
  ])("closes on %s, which moves the trigger away from it", (_case, move) => {
    render(<Actions placement="fixed" />);
    fireEvent.click(trigger());

    move();

    expect(item()).not.toBeInTheDocument();
  });

  it("stays open on a scroll that leaves its trigger in place, as when the page holds steady over a live update", () => {
    render(<Actions placement="fixed" />);
    fireEvent.click(trigger());

    scrollTriggerBy(0);

    expect(item()).toBeInTheDocument();
  });

  it("stays open on a scroll inside it", () => {
    render(<Actions placement="fixed" />);
    fireEvent.click(trigger());

    fireEvent.scroll(panel());

    expect(item()).toBeInTheDocument();
  });
});
