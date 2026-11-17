import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ApiError } from "../api";
import { Confirm } from "./Confirm";

describe("Confirm", () => {
  it("stays open and shows the error when the action fails (regression: it closed on failure)", async () => {
    const onClose = vi.fn();
    render(
      <Confirm
        title="Approve?"
        body="Sure?"
        confirmLabel="Approve"
        onClose={onClose}
        onConfirm={() => Promise.reject(new ApiError(409, "Already decided"))}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Already decided");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("lets optional text stay empty", () => {
    render(
      <Confirm
        title="Close?"
        body="Close it"
        confirmLabel="Close board"
        optionalText="Why (optional)"
        onClose={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "Close board" })).toBeEnabled();
  });

  it("requires required text", () => {
    render(
      <Confirm
        title="Tombstone?"
        body="Gone"
        confirmLabel="Tombstone"
        requireText="Reason"
        onClose={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "Tombstone" })).toBeDisabled();
  });
});
