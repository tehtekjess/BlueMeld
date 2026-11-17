import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { useState, type ReactElement } from "react";
import type { MapNode } from "@shared/types";
import { Menu } from "@shared/ui/Menu";
import { Modal } from "@shared/ui/Modal";
import { useMapMenu } from "../space/networkmap/useMapMenu";
import { Drawer } from "./Drawer";

const node = { id: "sys_dc01", label: "DC-01" } as MapNode;

/** The drawer, with a button that opens the map's right-click menu over it. */
function DrawerAndMapMenu({ onClose }: { onClose: () => void }): ReactElement {
  const { menu, setMenu, menuRef } = useMapMenu();
  return (
    <>
      <Drawer label="System DC-01" onClose={onClose} head={<h2>DC-01</h2>}>
        <button onClick={() => setMenu({ kind: "system", node, x: 1, y: 1 })}>Right-click DC-01</button>
      </Drawer>
      {menu?.kind === "system" && <div ref={menuRef}>Menu for {menu.node.label}</div>}
    </>
  );
}

describe("system drawer: Escape", () => {
  it("closes the drawer", () => {
    const onClose = vi.fn();
    render(
      <Drawer label="System DC-01" onClose={onClose} head={<h2>DC-01</h2>}>
        body
      </Drawer>,
    );

    fireEvent.keyDown(screen.getByRole("dialog", { name: "System DC-01" }), { key: "Escape" });

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes the map's right-click menu opened over it, and only that (regression: one Escape closed both)", () => {
    const onClose = vi.fn();
    render(<DrawerAndMapMenu onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: "Right-click DC-01" }));

    fireEvent.keyDown(screen.getByText("Menu for DC-01"), { key: "Escape" });

    expect(screen.queryByText("Menu for DC-01")).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes a menu inside it first", () => {
    const onClose = vi.fn();
    render(
      <Drawer label="System DC-01" onClose={onClose} head={<h2>DC-01</h2>}>
        <Menu trigger={(open) => <button onClick={open}>More</button>}>{() => <button>Split…</button>}</Menu>
      </Drawer>,
    );
    fireEvent.click(screen.getByRole("button", { name: "More" }));

    fireEvent.keyDown(screen.getByRole("button", { name: "Split…" }), { key: "Escape" });

    expect(screen.queryByRole("button", { name: "Split…" })).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes a dialog opened from it first", () => {
    const onClose = vi.fn();
    function WithDialog(): ReactElement {
      const [dialog, setDialog] = useState(false);
      return (
        <Drawer label="System DC-01" onClose={onClose} head={<h2>DC-01</h2>}>
          <button onClick={() => setDialog(true)}>Merge into…</button>
          {dialog && (
            <Modal title="Merge DC-01 into…" onClose={() => setDialog(false)}>
              Pick a system
            </Modal>
          )}
        </Drawer>
      );
    }
    render(<WithDialog />);
    fireEvent.click(screen.getByRole("button", { name: "Merge into…" }));

    fireEvent.keyDown(screen.getByText("Pick a system"), { key: "Escape" });

    expect(screen.queryByText("Pick a system")).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
});
