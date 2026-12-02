import { afterEach, describe, expect, it } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { mockApi, renderPage } from "../../test/render";
import { TeamRequirements } from "./TeamRequirements";
import teamView from "../../test/fixtures/api/workspace-plan-requirements.json";
import type { PlanRequirement, PlanRequirements } from "@shared/types";

const recorded = teamView as unknown as PlanRequirements;
const [first, second] = recorded.requirements as [PlanRequirement, PlanRequirement, ...PlanRequirement[]];
const PLAN = "GET /workspaces/ws_1/plan/requirements";

function open(rows: PlanRequirement[] = recorded.requirements) {
  const api = mockApi({ [PLAN]: { ...recorded, requirements: rows } });
  return { ...renderPage(<TeamRequirements wsId="ws_1" />), api };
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

  it("says where each stands for the team, as its plan does", async () => {
    const reopened = { ...first, status: "open" as const, team_answer: null };
    open([
      { ...second, status: "open", answer: null },
      { ...first, status: "open", answer: null, team_answer: null },
      reopened,
    ]);

    const [teamOnly, neither, again] = await screen.findAllByRole("listitem");
    expect(teamOnly).toHaveTextContent("Answered");
    expect(neither).toHaveTextContent("Open");
    expect(again).toHaveTextContent("Needs a fresh answer");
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
    const { api } = open([]);

    await waitFor(() => expect(api.called(PLAN)).toHaveLength(1));
    expect(screen.queryByRole("button", { name: /needs to know/ })).not.toBeInTheDocument();
  });
});
