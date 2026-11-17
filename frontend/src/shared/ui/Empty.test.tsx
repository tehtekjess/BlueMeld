import { describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DEFAULT_LABELS, makeMe, renderPage } from "../../test/render";
import { Button } from "./Button";
import { Empty } from "./Empty";

describe("Empty", () => {
  it("shows its title and what would fill it", () => {
    renderPage(<Empty title="No events yet">Make events from a card.</Empty>);

    expect(screen.getByText("No events yet")).toHaveClass("empty-title");
    expect(screen.getByText("Make events from a card.")).toBeInTheDocument();
  });

  it("says first what the missing thing is, the term explained on focus", async () => {
    renderPage(<Empty title="No events yet" term="event" />);

    const term = screen.getByRole("button", { name: "Event" });
    expect(term.parentElement).toHaveTextContent(
      "Event: one thing that happened at a known time, such as a sign-in, a connection or a program starting.",
    );
    await userEvent.tab();

    expect(screen.getByRole("tooltip")).toHaveTextContent("Events make up the board's timeline");
  });

  it("writes the term in the organization's labels", () => {
    const labels = { ...DEFAULT_LABELS, bulletin: "Advisory", intel_cell: "Fusion cell" };
    renderPage(<Empty title="No advisories yet" term="bulletin" />, { me: makeMe({ org: { labels } }) });

    expect(screen.getByRole("button", { name: "Advisory" }).parentElement).toHaveTextContent(
      "Advisory: a release from the Fusion cell to the teams",
    );
  });

  it("offers the next thing to do", async () => {
    const onAdd = vi.fn();
    renderPage(
      <Empty title="No evidence yet" action={<Button onClick={onAdd}>Add findings</Button>}>
        Add what you found.
      </Empty>,
    );

    await userEvent.click(screen.getByRole("button", { name: "Add findings" }));

    expect(onAdd).toHaveBeenCalledTimes(1);
  });

  it("offers nothing when there is nothing the viewer can do", () => {
    renderPage(<Empty title="No evidence yet">Add what you found.</Empty>);

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(document.querySelector(".empty-action")).toBeNull();
  });
});
