import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { useState, type ReactElement } from "react";
import { Modal } from "@shared/ui/Modal";
import { ReplayOverlay } from "./ReplayOverlay";

describe("Management replay overlay", () => {
  it("closes on Escape before any player shows (regression: only a mounted player heard Escape)", () => {
    const onClose = vi.fn();
    render(
      <ReplayOverlay onClose={onClose}>
        <p>Loading…</p>
      </ReplayOverlay>,
    );

    fireEvent.keyDown(screen.getByText("Loading…"), { key: "Escape" });

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("leaves Escape to the browser while its player is in presentation mode", () => {
    const onClose = vi.fn();
    render(
      <ReplayOverlay onClose={onClose}>
        <div className="rp rp-present">Playing</div>
      </ReplayOverlay>,
    );

    fireEvent.keyDown(screen.getByText("Playing"), { key: "Escape" });

    expect(onClose).not.toHaveBeenCalled();
  });

  it("lets a dialog opened over it close first", () => {
    const onClose = vi.fn();
    function WithDialog(): ReactElement {
      const [dialog, setDialog] = useState(false);
      return (
        <ReplayOverlay onClose={onClose}>
          <button onClick={() => setDialog(true)}>Export</button>
          {dialog && (
            <Modal title="Export" onClose={() => setDialog(false)}>
              Export options
            </Modal>
          )}
        </ReplayOverlay>
      );
    }
    render(<WithDialog />);
    fireEvent.click(screen.getByRole("button", { name: "Export" }));

    fireEvent.keyDown(screen.getByText("Export options"), { key: "Escape" });

    expect(screen.queryByText("Export options")).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
});
