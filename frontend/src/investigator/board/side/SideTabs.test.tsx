import { describe, expect, it, vi } from "vitest";
import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { mockApi } from "../../../test/render";
import { SideTabs } from "./SideTabs";
import { recordedBoard, renderInBoard } from "../boardTestKit";
import events from "../../../test/fixtures/api/investigation-events.json";
import evidence from "../../../test/fixtures/api/investigation-evidence.json";
import observables from "../../../test/fixtures/api/investigation-observables.json";

function routes() {
  return mockApi({
    "GET /investigations/:id/events": events,
    "GET /investigations/:id/observables": observables,
    "GET /investigations/:id/evidence": evidence,
  });
}

describe("Side pane tabs", () => {
  it("counts the events, TTP reports, observables and evidence", async () => {
    routes();
    renderInBoard(<SideTabs tab="summary" onTab={vi.fn()} />);

    expect(await screen.findByRole("tab", { name: `Events ${events.length}` })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: `TTP reports ${recordedBoard.ttp_counts.total}` })).toBeInTheDocument();
    expect(await screen.findByRole("tab", { name: `Observables ${observables.length}` })).toBeInTheDocument();
    expect(await screen.findByRole("tab", { name: `Evidence ${evidence.length}` })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Systems" })).toBeInTheDocument();
  });

  it("shows no count while a list loads", () => {
    routes();
    renderInBoard(<SideTabs tab="summary" onTab={vi.fn()} />);

    expect(screen.getByRole("tab", { name: "Events" })).toBeInTheDocument();
  });

  it("marks the open tab, and switches on a click", async () => {
    routes();
    const onTab = vi.fn();
    renderInBoard(<SideTabs tab="events" onTab={onTab} />);
    expect(screen.getByRole("tab", { selected: true })).toHaveTextContent(/^Events/);

    await userEvent.click(screen.getByRole("tab", { name: "Systems" }));

    expect(onTab).toHaveBeenCalledWith("systems");
  });

  it("explains a tab's term when it takes the keyboard focus, in the organization's labels", async () => {
    routes();
    renderInBoard(<SideTabs tab="summary" onTab={vi.fn()} />);

    await userEvent.tab();
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument(); // Summary is not a glossary term
    await userEvent.tab();

    const tip = screen.getByRole("tooltip");
    expect(tip).toHaveTextContent("Event");
    expect(screen.getByRole("tab", { name: /^Events/ })).toHaveAttribute("aria-describedby", tip.id);
    expect(screen.getByRole("tab", { name: /^Events/ })).not.toHaveAttribute("title");
    await userEvent.tab();
    await userEvent.tab();
    expect(screen.getByRole("tooltip")).toHaveTextContent("Observables link your board to other boards");
  });

  it("closes a tab's explanation on Escape", async () => {
    routes();
    renderInBoard(<SideTabs tab="summary" onTab={vi.fn()} />);
    await userEvent.tab();
    await userEvent.tab();

    await userEvent.keyboard("{Escape}");

    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("names the Fusion cell in the TTP reports tab's explanation", () => {
    routes();
    renderInBoard(<SideTabs tab="summary" onTab={vi.fn()} />);

    act(() => screen.getByRole("tab", { name: /^TTP reports/ }).focus());

    expect(screen.getByRole("tooltip")).toHaveTextContent("You submit it to the Fusion cell");
  });
});
