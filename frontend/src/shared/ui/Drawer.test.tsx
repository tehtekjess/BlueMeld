import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { Drawer } from "./Drawer";
import { Modal } from "./Modal";

/** A button that opens a drawer, which can open a dialog over it. */
function Opener({ withDialog = false }: { withDialog?: boolean }) {
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState(withDialog);
  return (
    <>
      <button onClick={() => setOpen(true)}>Open it</button>
      {open && (
        <Drawer label="Helper" head={<h2>Helper</h2>} onClose={() => setOpen(false)}>
          <button onClick={() => setDialog(true)}>Act</button>
        </Drawer>
      )}
      {open && dialog && (
        <Modal title="Acting" onClose={() => setDialog(false)}>
          dialog body
        </Modal>
      )}
    </>
  );
}

describe("Drawer", () => {
  it("is a dialog named by its label that takes the focus, and gives it back to its opener when it closes", async () => {
    render(<Opener />);

    await userEvent.click(screen.getByRole("button", { name: "Open it" }));
    const drawer = screen.getByRole("dialog", { name: "Helper" });
    expect(drawer).toHaveFocus();
    await userEvent.click(screen.getByRole("button", { name: "Close Helper" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open it" })).toHaveFocus();
  });

  it("leaves the page beside it usable: it has no overlay", async () => {
    render(<Opener />);

    await userEvent.click(screen.getByRole("button", { name: "Open it" }));

    expect(screen.getByRole("dialog", { name: "Helper" })).not.toHaveAttribute("aria-modal");
    expect(document.querySelector(".overlay")).toBeNull();
  });

  it("closes on Escape, but only once a dialog opened over it has closed", async () => {
    render(<Opener />);
    await userEvent.click(screen.getByRole("button", { name: "Open it" }));
    await userEvent.click(screen.getByRole("button", { name: "Act" }));
    expect(screen.getByRole("dialog", { name: "Acting" })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Acting" })).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Helper" })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Helper" })).not.toBeInTheDocument();
  });
});
