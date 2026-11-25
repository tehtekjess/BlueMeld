import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { Modal } from "./Modal";

describe("Modal", () => {
  it("closes only the topmost dialog on Escape (regression: one Escape closed every dialog)", () => {
    function Nested() {
      const [outer, setOuter] = useState(true);
      const [inner, setInner] = useState(true);
      return (
        <>
          {outer && (
            <Modal title="Outer" onClose={() => setOuter(false)}>
              outer body
            </Modal>
          )}
          {inner && (
            <Modal title="Inner" onClose={() => setInner(false)}>
              inner body
            </Modal>
          )}
        </>
      );
    }
    render(<Nested />);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByText("inner body")).not.toBeInTheDocument();
    expect(screen.getByText("outer body")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByText("outer body")).not.toBeInTheDocument();
  });

  it("is named by its title, so a screen reader announces it (regression: every dialog was unnamed)", () => {
    render(
      <Modal title="Merge WEB-01 into…" onClose={() => undefined}>
        body
      </Modal>,
    );

    expect(screen.getByRole("dialog", { name: "Merge WEB-01 into…" })).toBeInTheDocument();
  });

  it("puts the focus in its first field", () => {
    render(
      <Modal title="Rename" onClose={() => undefined}>
        <button>Pick a colour</button>
        <input aria-label="Name" />
      </Modal>,
    );

    expect(screen.getByRole("textbox", { name: "Name" })).toHaveFocus();
  });

  it("takes the focus itself when it has no field, so keys no longer reach the page behind it (regression: the focus stayed behind a confirmation, where Enter pressed what opened it)", () => {
    render(<button>Layout</button>);
    screen.getByRole("button", { name: "Layout" }).focus();

    render(
      <Modal title="Reset the whole map?" onClose={() => undefined}>
        Every system goes back to the automatic layout.
      </Modal>,
    );

    expect(screen.getByRole("dialog", { name: "Reset the whole map?" })).toHaveFocus();
  });

  it("leaves the focus on the control its content gave it", () => {
    render(
      <Modal title="Pick one" onClose={() => undefined}>
        <button>First</button>
        <button autoFocus>Second</button>
      </Modal>,
    );

    expect(screen.getByRole("button", { name: "Second" })).toHaveFocus();
  });

  it("gives the focus back to what opened it when it closes", () => {
    render(<button>Earlier versions</button>);
    const opener = screen.getByRole("button", { name: "Earlier versions" });
    opener.focus();

    const { unmount } = render(
      <Modal title="Versions" onClose={() => undefined}>
        <input aria-label="Find" />
      </Modal>,
    );
    expect(screen.getByRole("textbox", { name: "Find" })).toHaveFocus();
    unmount();

    expect(opener).toHaveFocus();
  });

  it("leaves the focus where the page put it when the dialog closed", () => {
    render(
      <>
        <button>Remove</button>
        <input aria-label="Add a fact" />
      </>,
    );
    screen.getByRole("button", { name: "Remove" }).focus();
    const { unmount } = render(
      <Modal title="Remove this fact?" onClose={() => undefined}>
        Sure?
      </Modal>,
    );

    screen.getByRole("textbox", { name: "Add a fact" }).focus();
    unmount();

    expect(screen.getByRole("textbox", { name: "Add a fact" })).toHaveFocus();
  });

  it("leaves the focus where it was when the caller moves it", () => {
    render(<button>Show secret</button>);
    screen.getByRole("button", { name: "Show secret" }).focus();

    render(
      <Modal title="Secret" onClose={() => undefined} initialFocus={false}>
        The secret
      </Modal>,
    );

    expect(screen.getByRole("button", { name: "Show secret" })).toHaveFocus();
  });
});
