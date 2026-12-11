import { useState, type ReactElement } from "react";
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FilterMenu } from "./FilterMenu";

const teams = ["One", "Two", "Three"].map((label) => ({ id: label.toLowerCase(), label }));

function Filtered(): ReactElement {
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  return (
    <>
      <FilterMenu
        label="Team"
        name="Filter by team"
        legend="Only these teams"
        items={teams}
        chosen={chosen}
        onChange={setChosen}
        find="Find a team"
        none="There are no teams."
      />
      <p>Chosen: {[...chosen].join(", ")}</p>
      <button type="button">After</button>
    </>
  );
}

const opener = () => screen.getByRole("button", { name: "Filter by team" });
const box = (name: string) => screen.getByRole("checkbox", { name });

describe("A button that opens a checklist which filters", () => {
  it("opens it, and stays open while several are ticked", async () => {
    render(<Filtered />);
    expect(opener()).toHaveTextContent("Team");
    expect(opener()).toHaveAttribute("aria-expanded", "false");

    await userEvent.click(opener());
    expect(opener()).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("group", { name: "Only these teams" })).toBeInTheDocument();
    await userEvent.click(box("Two"));
    await userEvent.click(box("Three"));

    expect(screen.getByText("Chosen: two, three")).toBeInTheDocument();
    expect(box("Two")).toBeChecked();
    expect(opener()).toHaveClass("on");
    await userEvent.click(box("Two"));
    await userEvent.click(box("Three"));
    expect(opener()).not.toHaveClass("on");
  });

  it("is used by keyboard alone, and Escape gives the focus back to the button", async () => {
    render(<Filtered />);
    opener().focus();
    await userEvent.keyboard("{Enter}");

    await userEvent.tab();
    expect(box("One")).toHaveFocus();
    await userEvent.keyboard(" ");
    expect(screen.getByText("Chosen: one")).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");

    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(opener()).toHaveFocus();
  });

  it("closes once the focus goes past it, or a press lands outside it", async () => {
    render(<Filtered />);
    await userEvent.click(opener());
    box("Three").focus();
    await userEvent.tab();
    expect(screen.getByRole("button", { name: "After" })).toHaveFocus();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();

    await userEvent.click(opener());
    await userEvent.click(screen.getByText(/^Chosen/));
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });
});
