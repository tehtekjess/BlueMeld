import { afterEach, describe, expect, it } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { mockApi, renderPage } from "../../test/render";
import { TeamRequirements } from "./TeamRequirements";
import teamSample from "../../test/fixtures/api/team-requirements.json";
import type { TeamRequirement } from "@shared/types";

const recorded = teamSample as unknown as TeamRequirement[];
const [first, second] = recorded as [TeamRequirement, TeamRequirement, ...TeamRequirement[]];

function open(rows: TeamRequirement[] = recorded) {
  const api = mockApi({ "GET /requirements": rows });
  return { ...renderPage(<TeamRequirements />), api };
}

afterEach(() => localStorage.clear());

describe("What Management needs to know (above a team's boards)", () => {
  it("lists what is asked and where each stands, never an answer", async () => {
    open();

    expect(await screen.findByText(first.text)).toBeInTheDocument();
    expect(screen.getByText(second.text)).toBeInTheDocument();
    expect(screen.getAllByText("Answered").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Open").length).toBeGreaterThan(0);
    expect(screen.queryByText(/412 MB/)).not.toBeInTheDocument();
  });

  it("folds to its title, and stays folded next time", async () => {
    const { unmount } = open();

    await userEvent.click(await screen.findByRole("button", { name: /needs to know/ }));
    expect(screen.queryByText(first.text)).not.toBeInTheDocument();
    unmount();
    open();

    expect(await screen.findByRole("button", { name: /needs to know/ })).toHaveAttribute("aria-expanded", "false");
  });

  it("shows nothing while no requirement is open or answered", async () => {
    const { api } = open([{ ...first, status: "closed" }]);

    await waitFor(() => expect(api.called("GET /requirements")).toHaveLength(1));
    expect(screen.queryByRole("button", { name: /needs to know/ })).not.toBeInTheDocument();
  });
});
