import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StepList, type StepItem } from "./StepList";

const STEPS: StepItem[] = [
  { id: "a", title: "Your firm's kit", state: "done" },
  { id: "b", title: "Networks", state: "skipped" },
  { id: "c", title: "Who confirms IOCs", state: "current" },
  { id: "d", title: "Internal domains", state: "todo" },
];

describe("StepList: the steps of a guided task", () => {
  it("says where each step stands in words, not only by colour, and marks the current one", () => {
    render(<StepList steps={STEPS} label="Setup steps" onPick={vi.fn()} />);
    const list = within(screen.getByRole("navigation", { name: "Setup steps" })).getByRole("list");
    expect(
      within(list)
        .getAllByRole("button")
        .map((b) => b.getAttribute("aria-label")),
    ).toEqual([
      "Your firm's kit, Done",
      "Networks, Skipped",
      "Who confirms IOCs, Current step",
      "Internal domains, Not done yet",
    ]);
    expect(within(list).getByText("Skipped")).toBeVisible();
    expect(within(list).getByRole("button", { name: /Who confirms IOCs/ })).toHaveAttribute("aria-current", "step");
  });

  it("opens a step when one is picked, and folds the list back into its line", async () => {
    const onPick = vi.fn();
    render(<StepList steps={STEPS} label="Setup steps" onPick={onPick} />);
    const toggle = screen.getByRole("button", { name: /Step 3 of 4/ });
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(screen.getByRole("button", { name: /Internal domains/ }));
    expect(onPick).toHaveBeenCalledWith("d");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
  });

  it("shows the steps without buttons when they can't be picked, and a row across a card has no fold", () => {
    render(<StepList steps={STEPS} label="Setup steps" layout="bar" />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "Your firm's kit(Done)",
      "2NetworksSkipped(Skipped)",
      "3Who confirms IOCs(Current step)",
      "4Internal domains(Not done yet)",
    ]);
  });
});
