import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { useState, type ReactElement } from "react";
import userEvent from "@testing-library/user-event";
import { ActionMenu, type MenuActions } from "./ActionMenu";
import { Modal } from "./Modal";

/** A menu of actions, one of which opens a dialog. */
function Actions({ onPick = vi.fn() }: { onPick?: (label: string) => void }): ReactElement {
  const [renaming, setRenaming] = useState(false);
  const groups: MenuActions[] = [
    {
      actions: [
        { label: "Rename", onPick: () => setRenaming(true) },
        { label: "Copy", onPick: () => onPick("Copy") },
      ],
    },
    {
      label: "Size",
      actions: [
        { label: "Large", chosen: true, onPick: () => onPick("Large") },
        { label: "Small", chosen: false, onPick: () => onPick("Small") },
      ],
    },
    { label: "Nothing here", actions: [] },
  ];
  return (
    <>
      <p id="what">The first row</p>
      <ActionMenu button={{ label: "More actions", describedBy: "what", icon: "…" }} groups={groups} />
      {renaming && (
        <Modal title="Rename" onClose={() => setRenaming(false)}>
          <input aria-label="Name" />
        </Modal>
      )}
    </>
  );
}

/** The focus goes nowhere, as a browser sends it from a button once it is disabled (jsdom keeps it there). */
function loseFocus(): void {
  const gone = document.createElement("button");
  document.body.append(gone);
  gone.focus();
  gone.remove();
}

const opener = () => screen.getByRole("button", { name: "More actions" });
const items = () =>
  within(opener().parentElement!)
    .getAllByRole("button")
    .slice(1)
    .map((b) => b.textContent);

/** A menu of one action that keeps nothing busy, on a button something else may keep busy. */
function CopyMenu({ busy }: { busy: boolean }): ReactElement {
  return (
    <ActionMenu
      button={{ label: "More actions", icon: "…", busy }}
      groups={[{ actions: [{ label: "Copy", onPick: vi.fn() }] }]}
    />
  );
}

describe("A menu of actions", () => {
  it("opens from its button, which says what it is for, and lists them in their groups", async () => {
    const { container } = render(<Actions />);
    expect(opener()).toHaveAccessibleDescription("The first row");
    expect(opener()).toHaveAttribute("aria-expanded", "false");

    await userEvent.click(opener());

    expect(opener()).toHaveAttribute("aria-expanded", "true");
    // each one of a group that has a heading says it, for someone who can't see the heading
    expect(items()).toEqual(["Rename", "Copy", "Size: Large", "Size: Small"]);
    expect(screen.getByRole("group", { name: "Size" })).toBeInTheDocument();
    expect(container.querySelectorAll("hr")).toHaveLength(1); // between groups, and none for an empty one
    expect(screen.queryByText("Nothing here")).not.toBeInTheDocument();
  });

  it("marks the one chosen of a group, and no other action", async () => {
    render(<Actions />);
    await userEvent.click(opener());

    expect(screen.getByRole("button", { name: "Size: Large" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Size: Small" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "Rename" })).not.toHaveAttribute("aria-pressed");
  });

  it("holds in a tooltip the whole of what a menu may cut, and of nothing else", async () => {
    const long = "#6 The actor used the finance share's service account to read every folder";
    const actions = [long, "Copy"].map((label) => ({ label, onPick: vi.fn() }));
    render(<ActionMenu button={{ label: "More actions" }} groups={[{ label: "Worked in", actions }]} />);

    await userEvent.click(opener());

    expect(screen.getByText(long)).toHaveAttribute("title", long);
    expect(screen.getByText("Copy")).not.toHaveAttribute("title");
    expect(screen.getByRole("button", { name: `Worked in: ${long}` })).toBeInTheDocument();
  });

  it("closes when one is picked, the focus going back to its button", async () => {
    const onPick = vi.fn();
    render(<Actions onPick={onPick} />);

    await userEvent.click(opener());
    await userEvent.click(screen.getByRole("button", { name: "Size: Small" }));

    expect(onPick.mock.calls).toEqual([["Small"]]);
    expect(opener()).toHaveAttribute("aria-expanded", "false");
    expect(opener()).toHaveFocus();
  });

  it("gives the focus back to its button when a dialog it opened closes", async () => {
    render(<Actions />);
    opener().focus();
    await userEvent.keyboard("{Enter}");
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveFocus();

    await userEvent.keyboard("{Escape}");

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(opener()).toHaveFocus();
  });

  it("takes the focus back after a busy spell only when the action picked began it", async () => {
    const { rerender } = render(<CopyMenu busy={false} />);
    await userEvent.click(opener());
    await userEvent.click(screen.getByRole("button", { name: "Copy" }));

    rerender(<CopyMenu busy />);
    loseFocus(); // as a browser does while the button is disabled
    rerender(<CopyMenu busy={false} />);

    expect(document.body).toHaveFocus();
  });
});
